import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const statusFilter = (req.nextUrl.searchParams.get('status') ?? '').trim();

    const data = await withPlatformContext(async (db) => {
      const { rows: subscriptions } = await db.query(
        `SELECT s.id, s.restaurant_id, s.billing_cycle, s.status, s.trial_ends_at,
                s.current_period_start, s.current_period_end, s.grace_ends_at,
                s.cancelled_at, s.is_comp, s.comp_reason, s.created_at,
                r.name AS restaurant_name, r.slug AS restaurant_slug, r.onboarding_status,
                sp.code AS plan_code, sp.name AS plan_name,
                pv.monthly_price_poisha, pv.yearly_price_poisha
         FROM subscriptions s
         JOIN restaurants r ON r.id = s.restaurant_id
         JOIN plan_versions pv ON pv.id = s.plan_version_id
         JOIN subscription_plans sp ON sp.id = pv.plan_id
         WHERE ($1 = '' OR s.status = $1)
         ORDER BY s.current_period_end ASC`,
        [statusFilter]
      );

      const { rows: [summary] } = await db.query<{
        active_count: string;
        trial_count: string;
        grace_count: string;
        expired_count: string;
        comped_count: string;
        expiring_7d_count: string;
        mrr_poisha: string;
      }>(`
        SELECT
          COUNT(*) FILTER (WHERE s.status = 'active')::text AS active_count,
          COUNT(*) FILTER (WHERE s.status = 'trial')::text AS trial_count,
          COUNT(*) FILTER (WHERE s.status = 'grace')::text AS grace_count,
          COUNT(*) FILTER (WHERE s.status IN ('expired','cancelled','suspended'))::text AS expired_count,
          COUNT(*) FILTER (WHERE s.is_comp = TRUE)::text AS comped_count,
          COUNT(*) FILTER (WHERE s.status IN ('trial','active','grace') AND s.is_comp = FALSE AND s.current_period_end <= NOW() + INTERVAL '7 days')::text AS expiring_7d_count,
          COALESCE(SUM(
            CASE WHEN s.status IN ('active','past_due','grace') AND s.is_comp = FALSE
              THEN CASE WHEN s.billing_cycle = 'yearly' THEN pv.yearly_price_poisha / 12 ELSE pv.monthly_price_poisha END
              ELSE 0
            END
          ), 0)::text AS mrr_poisha
        FROM subscriptions s
        JOIN plan_versions pv ON pv.id = s.plan_version_id
      `);

      const { rows: invoices } = await db.query(`
        SELECT inv.*, r.name AS restaurant_name, r.slug AS restaurant_slug
        FROM invoices inv
        JOIN restaurants r ON r.id = inv.restaurant_id
        ORDER BY inv.created_at DESC
        LIMIT 40
      `);

      const mrrPoisha = Number(summary.mrr_poisha);
      return {
        summary: {
          activeCount: Number(summary.active_count),
          trialCount: Number(summary.trial_count),
          graceCount: Number(summary.grace_count),
          expiredCount: Number(summary.expired_count),
          compedCount: Number(summary.comped_count),
          expiring7dCount: Number(summary.expiring_7d_count),
          mrrPoisha,
          arrPoisha: mrrPoisha * 12,
        },
        subscriptions,
        invoices,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchSubscriptionSchema = z.object({
  subscriptionId: z.string().uuid(),
  action: z.enum(['renew', 'set_grace', 'cancel', 'reactivate', 'apply_coupon']),
  billingCycle: z.enum(['monthly', 'yearly']).optional(),
  graceDays: z.number().int().min(1).max(30).optional().default(3),
  couponCode: z.string().max(30).optional(),
  reason: z.string().min(2).max(300).default('Managed by Super Admin'),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = PatchSubscriptionSchema.parse(await req.json());

    await withPlatformContext(async (db) => {
      const { rows: subRows } = await db.query<{
        id: string;
        restaurant_id: string;
        plan_version_id: string;
        billing_cycle: 'monthly' | 'yearly';
        status: string;
        monthly_price_poisha: string;
        yearly_price_poisha: string;
      }>(
        `SELECT s.id, s.restaurant_id, s.plan_version_id, s.billing_cycle, s.status,
                pv.monthly_price_poisha, pv.yearly_price_poisha
         FROM subscriptions s
         JOIN plan_versions pv ON pv.id = s.plan_version_id
         WHERE s.id = $1 LIMIT 1`,
        [body.subscriptionId]
      );
      if (subRows.length === 0) throw new DomainError('Subscription not found', 404, 'SUBSCRIPTION_NOT_FOUND');
      const sub = subRows[0];

      if (body.action === 'renew') {
        const cycle = body.billingCycle ?? sub.billing_cycle;
        const days = cycle === 'yearly' ? 365 : 30;
        const price = cycle === 'yearly' ? Number(sub.yearly_price_poisha) : Number(sub.monthly_price_poisha);
        await db.query(
          `UPDATE subscriptions SET
             billing_cycle = $1,
             status = 'active',
             grace_ends_at = NULL,
             cancelled_at = NULL,
             current_period_start = NOW(),
             current_period_end = GREATEST(current_period_end, NOW()) + make_interval(days => $2::int),
             updated_at = NOW()
           WHERE id = $3`,
          [cycle, days, sub.id]
        );
        const invNum = `INV-REN-${Date.now().toString().slice(-8)}`;
        await db.query(
          `INSERT INTO invoices (restaurant_id, subscription_id, invoice_number, amount_poisha, discount_poisha, total_poisha, status, due_date, paid_at)
           VALUES ($1, $2, $3, $4, 0, $4, 'paid', NOW(), NOW())`,
          [sub.restaurant_id, sub.id, invNum, price]
        );
      } else if (body.action === 'set_grace') {
        await db.query(
          `UPDATE subscriptions SET
             status = 'grace',
             grace_ends_at = NOW() + make_interval(days => $1::int),
             updated_at = NOW()
           WHERE id = $2`,
          [body.graceDays, sub.id]
        );
      } else if (body.action === 'cancel') {
        await db.query(
          `UPDATE subscriptions SET
             status = 'cancelled',
             cancelled_at = NOW(),
             cancellation_reason = $1,
             updated_at = NOW()
           WHERE id = $2`,
          [body.reason, sub.id]
        );
      } else if (body.action === 'reactivate') {
        await db.query(
          `UPDATE subscriptions SET
             status = 'active',
             cancelled_at = NULL,
             grace_ends_at = NULL,
             current_period_end = GREATEST(current_period_end, NOW() + INTERVAL '30 days'),
             updated_at = NOW()
           WHERE id = $1`,
          [sub.id]
        );
      } else if (body.action === 'apply_coupon') {
        if (!body.couponCode?.trim()) throw new DomainError('Coupon code required', 400, 'COUPON_REQUIRED');
        const code = body.couponCode.trim().toUpperCase();
        const { rows: cpRows } = await db.query<{
          id: string;
          discount_type: 'percentage' | 'fixed_poisha' | 'trial_extension_days';
          discount_value: number;
          max_redemptions: number | null;
          redemption_count: number;
          is_active: boolean;
        }>(`SELECT * FROM platform_coupons WHERE UPPER(code) = $1 FOR UPDATE`, [code]);
        if (cpRows.length === 0 || !cpRows[0].is_active) {
          throw new DomainError(`Invalid or inactive platform coupon: ${code}`, 400, 'INVALID_COUPON');
        }
        const cp = cpRows[0];
        if (cp.max_redemptions !== null && cp.redemption_count >= cp.max_redemptions) {
          throw new DomainError(`Coupon ${code} redemption limit reached`, 400, 'COUPON_LIMIT_REACHED');
        }

        await db.query(`UPDATE platform_coupons SET redemption_count = redemption_count + 1 WHERE id = $1`, [cp.id]);
        if (cp.discount_type === 'trial_extension_days') {
          await db.query(
            `UPDATE subscriptions SET
               current_period_end = GREATEST(current_period_end, NOW()) + make_interval(days => $1::int),
               manual_override_notes = $2,
               updated_at = NOW()
             WHERE id = $3`,
            [cp.discount_value, `Coupon ${code} applied (+${cp.discount_value}d)`, sub.id]
          );
        } else {
          await db.query(
            `UPDATE subscriptions SET manual_override_notes = $1, updated_at = NOW() WHERE id = $2`,
            [`Coupon ${code} applied (${cp.discount_type}: ${cp.discount_value})`, sub.id]
          );
        }
      }

      await writeAuditLog(db, {
        restaurantId: sub.restaurant_id,
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: `super_admin.subscription_${body.action}`,
        entityType: 'subscription',
        entityId: sub.id,
        reason: body.reason,
        afterData: body,
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const { action } = z.object({ action: z.literal('run_sweep') }).parse(await req.json());

    const result = await withPlatformContext(async (db) => {
      // Move expired trial/active non-comped subscriptions into 3-day grace window
      const { rows: movedToGrace } = await db.query<{ id: string }>(
        `UPDATE subscriptions SET
           status = 'grace',
           grace_ends_at = COALESCE(grace_ends_at, NOW() + INTERVAL '3 days'),
           updated_at = NOW()
         WHERE status IN ('trial', 'active')
           AND is_comp = FALSE
           AND current_period_end < NOW()
         RETURNING id`
      );

      // Move expired grace subscriptions into expired
      const { rows: movedToExpired } = await db.query<{ id: string }>(
        `UPDATE subscriptions SET
           status = 'expired',
           updated_at = NOW()
         WHERE status = 'grace'
           AND is_comp = FALSE
           AND (grace_ends_at IS NULL OR grace_ends_at < NOW())
         RETURNING id`
      );

      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: `super_admin.subscription_${action}`,
        entityType: 'subscription',
        entityId: 'platform_sweep',
        afterData: { movedToGrace: movedToGrace.length, movedToExpired: movedToExpired.length },
      });

      return { movedToGrace: movedToGrace.length, movedToExpired: movedToExpired.length };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
