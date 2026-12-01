import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { hashPassword, requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';
import { slugify } from '@/lib/utils';
import { env } from '@/lib/env';
import { sendRestaurantApprovedEmail } from '@/lib/email/mailer';

const CreateTenantSchema = z.object({
  name: z.string().min(2).max(120),
  ownerName: z.string().min(2).max(100),
  ownerEmail: z.string().email(),
  ownerPhone: z.string().min(6).max(24),
  ownerPassword: z.string().min(8).max(128),
  city: z.string().default('Dhaka'),
  address: z.string().optional(),
  planCode: z.enum(['starter', 'growth', 'pro']).default('starter'),
  approveImmediately: z.boolean().default(true),
});

const ActionTenantSchema = z.object({
  restaurantId: z.string().uuid(),
  action: z.enum(['approve', 'reject', 'suspend', 'unsuspend', 'assign_plan', 'comp_account']),
  reason: z.string().min(3).max(400),
  planCode: z.enum(['starter', 'growth', 'pro']).optional(),
  compDays: z.number().int().min(1).max(365).optional(),
  suspendedMenuVisible: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = CreateTenantSchema.parse(await req.json());

    const result = await withPlatformContext(async (db) => {
      const email = body.ownerEmail.trim().toLowerCase();
      const { rows: existing } = await db.query<{ id: string }>(
        `SELECT id FROM users WHERE LOWER(email) = $1 OR phone = $2 LIMIT 1`,
        [email, body.ownerPhone.trim()]
      );
      if (existing.length > 0) {
        throw new DomainError('User with this email or phone already exists', 409, 'USER_EXISTS');
      }

      const passHash = await hashPassword(body.ownerPassword);
      const { rows: [owner] } = await db.query<{ id: string }>(
        `INSERT INTO users (email, phone, password_hash, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id`,
        [email, body.ownerPhone.trim(), passHash]
      );
      await db.query(`INSERT INTO user_profiles (user_id, full_name) VALUES ($1, $2)`, [owner.id, body.ownerName]);

      let slug = slugify(body.name) || 'restaurant';
      const { rows: slugCheck } = await db.query<{ id: string }>(`SELECT id FROM restaurants WHERE slug = $1`, [slug]);
      if (slugCheck.length > 0) slug = `${slug}-${Math.floor(1000 + Math.random() * 9000)}`;

      const { rows: [planVer] } = await db.query<{ id: string }>(
        `SELECT pv.id FROM plan_versions pv JOIN subscription_plans sp ON sp.id = pv.plan_id WHERE sp.code = $1 AND pv.is_current = TRUE LIMIT 1`,
        [body.planCode]
      );
      if (!planVer) throw new DomainError('Plan not found', 400, 'PLAN_NOT_FOUND');

      const onboardingStatus = body.approveImmediately ? 'approved' : 'pending_verification';
      const { rows: [rest] } = await db.query<{ id: string; slug: string }>(
        `INSERT INTO restaurants (slug, name, owner_user_id, email, phone, address, city, onboarding_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, slug`,
        [slug, body.name.trim(), owner.id, email, body.ownerPhone.trim(), body.address ?? null, body.city, onboardingStatus]
      );

      await db.query(`INSERT INTO restaurant_settings (restaurant_id) VALUES ($1)`, [rest.id]);
      await db.query(
        `INSERT INTO subscriptions (restaurant_id, plan_version_id, billing_cycle, status, current_period_end)
         VALUES ($1, $2, 'monthly', 'trial', NOW() + INTERVAL '14 days')`,
        [rest.id, planVer.id]
      );
      await db.query(
        `INSERT INTO restaurant_memberships (restaurant_id, user_id, role_code, status) VALUES ($1, $2, 'owner', 'active')`,
        [rest.id, owner.id]
      );
      await db.query(
        `INSERT INTO kitchen_stations (restaurant_id, code, name) VALUES ($1, 'kitchen', 'Main Kitchen'), ($1, 'drinks', 'Beverage Bar')`,
        [rest.id]
      );
      await db.query(
        `INSERT INTO restaurant_branches (restaurant_id, code, name, address, city, phone, is_main, is_active)
         VALUES ($1, 'MAIN', $2, $3, $4, $5, TRUE, TRUE)`,
        [rest.id, `${body.name.trim()} - Main Branch`, body.address ?? null, body.city, body.ownerPhone.trim()]
      );

      await writeAuditLog(db, {
        restaurantId: rest.id,
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'super_admin.tenant_created',
        entityType: 'restaurant',
        entityId: rest.id,
        reason: 'Created by Super Admin',
        afterData: { slug: rest.slug, name: body.name, planCode: body.planCode },
      });

      return rest;
    });

    return NextResponse.json({ ok: true, restaurant: result }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = ActionTenantSchema.parse(await req.json());

    await withPlatformContext(async (db) => {
      const { rows: restRows } = await db.query<{
        id: string;
        onboarding_status: string;
        name: string;
        slug: string;
        email: string | null;
      }>(`SELECT id, onboarding_status, name, slug, email FROM restaurants WHERE id = $1 LIMIT 1`, [body.restaurantId]);
      if (restRows.length === 0) throw new DomainError('Restaurant not found', 404, 'NOT_FOUND');
      const before = restRows[0];

      if (['approve', 'reject', 'suspend', 'unsuspend'].includes(body.action)) {
        const nextStatusMap: Record<string, string> = {
          approve: 'approved',
          reject: 'rejected',
          suspend: 'suspended',
          unsuspend: 'approved',
        };
        const nextStatus = nextStatusMap[body.action];
        await db.query(
          `UPDATE restaurants SET onboarding_status = $1,
             suspended_menu_visible = COALESCE($2, suspended_menu_visible),
             updated_at = NOW()
           WHERE id = $3`,
          [nextStatus, body.suspendedMenuVisible ?? null, body.restaurantId]
        );
        if (body.action === 'suspend') {
          await db.query(
            `UPDATE subscriptions SET status = 'suspended', updated_at = NOW() WHERE restaurant_id = $1`,
            [body.restaurantId]
          );
        } else if (body.action === 'unsuspend') {
          await db.query(
            `UPDATE subscriptions SET status = 'active', updated_at = NOW() WHERE restaurant_id = $1 AND status = 'suspended'`,
            [body.restaurantId]
          );
        }

        await writeAuditLog(db, {
          restaurantId: body.restaurantId,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: `super_admin.tenant_${body.action}`,
          entityType: 'restaurant',
          entityId: body.restaurantId,
          reason: body.reason,
          beforeData: { onboardingStatus: before.onboarding_status },
          afterData: { onboardingStatus: nextStatus },
        });

        if (body.action === 'approve' && before.email) {
          await sendRestaurantApprovedEmail({
            restaurantId: before.id,
            to: before.email,
            restaurantName: before.name,
            slug: before.slug,
            loginUrl: `${env.appUrl || 'http://localhost:3000'}/login`,
            db,
          }).catch(() => {});
        }
      } else if (body.action === 'assign_plan') {
        if (!body.planCode) throw new DomainError('planCode is required', 400, 'MISSING_PLAN');
        const { rows: [pv] } = await db.query<{ id: string }>(
          `SELECT pv.id FROM plan_versions pv JOIN subscription_plans sp ON sp.id = pv.plan_id WHERE sp.code = $1 AND pv.is_current = TRUE LIMIT 1`,
          [body.planCode]
        );
        if (!pv) throw new DomainError('Plan not found', 404, 'PLAN_NOT_FOUND');
        await db.query(
          `UPDATE subscriptions SET plan_version_id = $1, status = 'active', updated_at = NOW() WHERE restaurant_id = $2`,
          [pv.id, body.restaurantId]
        );
        await writeAuditLog(db, {
          restaurantId: body.restaurantId,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.plan_assigned',
          entityType: 'subscription',
          entityId: body.restaurantId,
          reason: body.reason,
          afterData: { planCode: body.planCode },
        });
      } else if (body.action === 'comp_account') {
        const days = body.compDays ?? 30;
        await db.query(
          `UPDATE subscriptions SET is_comp = TRUE, comp_reason = $1, status = 'active',
             current_period_end = GREATEST(current_period_end, NOW()) + make_interval(days => $2::int),
             updated_at = NOW()
           WHERE restaurant_id = $3`,
          [body.reason, days, body.restaurantId]
        );
        await writeAuditLog(db, {
          restaurantId: body.restaurantId,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.comp_granted',
          entityType: 'subscription',
          entityId: body.restaurantId,
          reason: body.reason,
          afterData: { compDays: days },
        });
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
