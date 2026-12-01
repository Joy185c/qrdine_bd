import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';

export async function GET() {
  try {
    await requireSuperAdmin();
    const data = await withPlatformContext(async (db) => {
      const { rows: plans } = await db.query(`
        SELECT sp.id, sp.code, sp.name, sp.description, sp.monthly_price_poisha, sp.yearly_price_poisha,
               sp.trial_days, sp.support_tier, sp.status, sp.sort_order,
               pv.id AS plan_version_id, pv.version_number,
               pe.max_tables, pe.max_branches, pe.max_staff, pe.max_menu_items,
               pe.monthly_order_limit, pe.storage_mb, pe.features,
               (SELECT COUNT(*)::int FROM subscriptions s WHERE s.plan_version_id = pv.id) AS subscriber_count
        FROM subscription_plans sp
        JOIN plan_versions pv ON pv.plan_id = sp.id AND pv.is_current = TRUE
        JOIN plan_entitlements pe ON pe.plan_version_id = pv.id
        ORDER BY sp.sort_order ASC, sp.created_at ASC
      `);
      const { rows: coupons } = await db.query(`SELECT * FROM platform_coupons ORDER BY created_at DESC`);
      return { plans, coupons };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const UpdatePlanSchema = z.object({
  planId: z.string().uuid(),
  name: z.string().min(2).max(80).optional(),
  description: z.string().max(300).nullable().optional(),
  monthlyPricePoisha: z.number().int().min(0),
  yearlyPricePoisha: z.number().int().min(0),
  trialDays: z.number().int().min(0).max(90).optional(),
  supportTier: z.string().min(2).max(40).optional(),
  status: z.enum(['active', 'archived']).optional(),
  maxTables: z.number().int().min(1),
  maxBranches: z.number().int().min(1).max(200).optional(),
  maxStaff: z.number().int().min(1),
  maxMenuItems: z.number().int().min(5),
  monthlyOrderLimit: z.number().int().min(50),
  storageMb: z.number().int().min(50).optional(),
  features: z.record(z.string(), z.boolean()).optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = UpdatePlanSchema.parse(await req.json());

    await withPlatformContext(async (db) => {
      const { rows: curVer } = await db.query<{ id: string; version_number: number }>(
        `SELECT id, version_number FROM plan_versions WHERE plan_id = $1 AND is_current = TRUE LIMIT 1`,
        [body.planId]
      );
      if (curVer.length === 0) throw new DomainError('Plan not found', 404, 'PLAN_NOT_FOUND');

      await db.query(
        `UPDATE subscription_plans SET
           name = COALESCE($1, name),
           description = COALESCE($2, description),
           monthly_price_poisha = $3,
           yearly_price_poisha = $4,
           trial_days = COALESCE($5, trial_days),
           support_tier = COALESCE($6, support_tier),
           status = COALESCE($7, status),
           updated_at = NOW()
         WHERE id = $8`,
        [
          body.name?.trim() ?? null,
          body.description ?? null,
          body.monthlyPricePoisha,
          body.yearlyPricePoisha,
          body.trialDays ?? null,
          body.supportTier ?? null,
          body.status ?? null,
          body.planId,
        ]
      );
      await db.query(
        `UPDATE plan_versions SET monthly_price_poisha = $1, yearly_price_poisha = $2 WHERE id = $3`,
        [body.monthlyPricePoisha, body.yearlyPricePoisha, curVer[0].id]
      );
      await db.query(
        `UPDATE plan_entitlements SET
           max_tables = $1,
           max_branches = COALESCE($2, max_branches),
           max_staff = $3,
           max_menu_items = $4,
           monthly_order_limit = $5,
           storage_mb = COALESCE($6, storage_mb),
           features = COALESCE($7::jsonb, features)
         WHERE plan_version_id = $8`,
        [
          body.maxTables,
          body.maxBranches ?? null,
          body.maxStaff,
          body.maxMenuItems,
          body.monthlyOrderLimit,
          body.storageMb ?? null,
          body.features ? JSON.stringify(body.features) : null,
          curVer[0].id,
        ]
      );

      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'super_admin.plan_updated',
        entityType: 'subscription_plan',
        entityId: body.planId,
        afterData: body,
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

const PostPlanOrCouponSchema = z.union([
  z.object({
    action: z.literal('create_plan'),
    code: z.string().min(2).max(30),
    name: z.string().min(2).max(80),
    description: z.string().max(300).optional(),
    monthlyPricePoisha: z.number().int().min(0),
    yearlyPricePoisha: z.number().int().min(0),
    trialDays: z.number().int().min(0).max(90).default(14),
    supportTier: z.string().default('standard'),
    maxTables: z.number().int().min(1).default(15),
    maxBranches: z.number().int().min(1).default(1),
    maxStaff: z.number().int().min(1).default(10),
    maxMenuItems: z.number().int().min(5).default(100),
    monthlyOrderLimit: z.number().int().min(50).default(3000),
    storageMb: z.number().int().min(50).default(512),
    features: z.record(z.string(), z.boolean()).default({ kds: true, online_payments: true }),
  }),
  z.object({
    action: z.literal('toggle_coupon'),
    couponId: z.string().uuid(),
    isActive: z.boolean(),
  }),
  z.object({
    action: z.literal('create_coupon').optional(),
    code: z.string().min(3).max(30),
    discountType: z.enum(['percentage', 'fixed_poisha', 'trial_extension_days']),
    discountValue: z.number().int().min(1),
    maxRedemptions: z.number().int().min(1).optional(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = PostPlanOrCouponSchema.parse(await req.json());

    await withPlatformContext(async (db) => {
      if ('action' in body && body.action === 'create_plan') {
        const cleanCode = body.code.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (cleanCode.length < 2) throw new DomainError('Invalid plan code', 400, 'INVALID_PLAN_CODE');

        const { rows: existing } = await db.query<{ id: string }>(
          `SELECT id FROM subscription_plans WHERE code = $1 LIMIT 1`,
          [cleanCode]
        );
        if (existing.length > 0) throw new DomainError(`Plan code ${cleanCode} already exists`, 409, 'PLAN_EXISTS');

        const { rows: [plan] } = await db.query<{ id: string }>(
          `INSERT INTO subscription_plans (code, name, description, monthly_price_poisha, yearly_price_poisha, trial_days, support_tier, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 10) RETURNING id`,
          [
            cleanCode,
            body.name.trim(),
            body.description?.trim() || null,
            body.monthlyPricePoisha,
            body.yearlyPricePoisha,
            body.trialDays,
            body.supportTier,
          ]
        );

        const { rows: [pv] } = await db.query<{ id: string }>(
          `INSERT INTO plan_versions (plan_id, version_number, monthly_price_poisha, yearly_price_poisha, is_current)
           VALUES ($1, 1, $2, $3, TRUE) RETURNING id`,
          [plan.id, body.monthlyPricePoisha, body.yearlyPricePoisha]
        );

        await db.query(
          `INSERT INTO plan_entitlements (plan_version_id, max_tables, max_branches, max_staff, max_menu_items, monthly_order_limit, storage_mb, features)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
          [
            pv.id,
            body.maxTables,
            body.maxBranches,
            body.maxStaff,
            body.maxMenuItems,
            body.monthlyOrderLimit,
            body.storageMb,
            JSON.stringify(body.features),
          ]
        );

        await writeAuditLog(db, {
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.plan_created',
          entityType: 'subscription_plan',
          entityId: plan.id,
          afterData: { code: cleanCode, name: body.name },
        });
        return;
      }

      if ('action' in body && body.action === 'toggle_coupon') {
        await db.query(`UPDATE platform_coupons SET is_active = $1 WHERE id = $2`, [
          body.isActive,
          body.couponId,
        ]);
        await writeAuditLog(db, {
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.coupon_toggled',
          entityType: 'platform_coupon',
          entityId: body.couponId,
          afterData: { isActive: body.isActive },
        });
        return;
      }

      const couponCode = (body as { code: string }).code.trim().toUpperCase();
      const couponBody = body as {
        discountType: 'percentage' | 'fixed_poisha' | 'trial_extension_days';
        discountValue: number;
        maxRedemptions?: number;
      };
      await db.query(
        `INSERT INTO platform_coupons (code, discount_type, discount_value, max_redemptions)
         VALUES ($1, $2, $3, $4)`,
        [couponCode, couponBody.discountType, couponBody.discountValue, couponBody.maxRedemptions ?? null]
      );
      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'super_admin.coupon_created',
        entityType: 'platform_coupon',
        entityId: couponCode,
        afterData: couponBody,
      });
    });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
