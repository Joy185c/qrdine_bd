import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { rawQuery, withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { fetchTenantEntitlements } from '@/lib/entitlements';
import { writeAuditLog } from '@/lib/audit';
import { sendSubscriptionNoticeEmail } from '@/lib/email/mailer';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['subscription.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const entitlements = await fetchTenantEntitlements(db, ctx.restaurantId);
      const { rows: [sub] } = await db.query(
        `SELECT * FROM subscriptions WHERE restaurant_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [ctx.restaurantId]
      );
      const { rows: [usage] } = await db.query<{
        tables_used: string;
        staff_used: string;
        branches_used: string;
        items_used: string;
        orders_month: string;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM restaurant_tables WHERE restaurant_id = $1)::text AS tables_used,
           (SELECT COUNT(*) FROM restaurant_memberships WHERE restaurant_id = $1 AND status != 'disabled')::text AS staff_used,
           (SELECT COUNT(*) FROM restaurant_branches WHERE restaurant_id = $1 AND is_active = TRUE)::text AS branches_used,
           (SELECT COUNT(*) FROM menu_items WHERE restaurant_id = $1 AND deleted_at IS NULL)::text AS items_used,
           (SELECT COUNT(*) FROM orders WHERE restaurant_id = $1 AND created_at >= DATE_TRUNC('month', NOW()) AND status NOT IN ('cancelled','rejected'))::text AS orders_month`,
        [ctx.restaurantId]
      );
      const { rows: invoices } = await db.query(
        `SELECT * FROM invoices WHERE restaurant_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [ctx.restaurantId]
      );
      const { rows: plans } = await rawQuery(
        `SELECT sp.id, sp.code, sp.name, sp.description, sp.monthly_price_poisha, sp.yearly_price_poisha,
                pe.max_tables, pe.max_branches, pe.max_staff, pe.max_menu_items, pe.monthly_order_limit, pe.features
         FROM subscription_plans sp
         JOIN plan_versions pv ON pv.plan_id = sp.id AND pv.is_current = TRUE
         JOIN plan_entitlements pe ON pe.plan_version_id = pv.id
         WHERE sp.status = 'active'
         ORDER BY sp.sort_order ASC`
      );

      return {
        entitlements,
        subscription: sub ?? null,
        usage: {
          tablesUsed: Number(usage.tables_used),
          staffUsed: Number(usage.staff_used),
          branchesUsed: Number(usage.branches_used),
          itemsUsed: Number(usage.items_used),
          ordersThisMonth: Number(usage.orders_month),
        },
        invoices,
        plans,
      };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const ChangePlanSchema = z.object({
  planCode: z.string().min(2).max(30),
  billingCycle: z.enum(['monthly', 'yearly']).default('monthly'),
  couponCode: z.string().max(30).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['subscription.manage']);
    const body = ChangePlanSchema.parse(await req.json());

    const result = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: [pv] } = await rawQuery<{
        id: string;
        monthly_price_poisha: string;
        yearly_price_poisha: string;
      }>(
        `SELECT pv.id, pv.monthly_price_poisha, pv.yearly_price_poisha
         FROM plan_versions pv
         JOIN subscription_plans sp ON sp.id = pv.plan_id
         WHERE sp.code = $1 AND sp.status = 'active' AND pv.is_current = TRUE LIMIT 1`,
        [body.planCode.trim().toLowerCase()]
      );
      if (!pv) throw new DomainError('Plan unavailable', 404, 'PLAN_NOT_FOUND');

      const basePrice = body.billingCycle === 'yearly' ? Number(pv.yearly_price_poisha) : Number(pv.monthly_price_poisha);
      let discountPoisha = 0;
      let extraTrialDays = 0;

      if (body.couponCode?.trim()) {
        const code = body.couponCode.trim().toUpperCase();
        const { rows: cpRows } = await rawQuery<{
          id: string;
          discount_type: 'percentage' | 'fixed_poisha' | 'trial_extension_days';
          discount_value: number;
          max_redemptions: number | null;
          redemption_count: number;
          is_active: boolean;
        }>(`SELECT * FROM platform_coupons WHERE UPPER(code) = $1 LIMIT 1`, [code]);
        if (cpRows.length === 0 || !cpRows[0].is_active) {
          throw new DomainError(`Invalid or inactive coupon: ${code}`, 400, 'INVALID_COUPON');
        }
        const cp = cpRows[0];
        if (cp.max_redemptions !== null && cp.redemption_count >= cp.max_redemptions) {
          throw new DomainError(`Coupon ${code} has reached its redemption limit`, 400, 'COUPON_LIMIT_REACHED');
        }
        if (cp.discount_type === 'percentage') {
          discountPoisha = Math.round((basePrice * cp.discount_value) / 100);
        } else if (cp.discount_type === 'fixed_poisha') {
          discountPoisha = Math.min(basePrice, cp.discount_value);
        } else if (cp.discount_type === 'trial_extension_days') {
          extraTrialDays = cp.discount_value;
        }
        await rawQuery(`UPDATE platform_coupons SET redemption_count = redemption_count + 1 WHERE id = $1`, [cp.id]);
      }

      const finalTotal = Math.max(0, basePrice - discountPoisha);
      const totalDays = (body.billingCycle === 'yearly' ? 365 : 30) + extraTrialDays;

      const { rows: [sub] } = await db.query<{ id: string }>(
        `UPDATE subscriptions SET
           plan_version_id = $1, billing_cycle = $2, status = 'active',
           grace_ends_at = NULL, cancelled_at = NULL,
           current_period_start = NOW(),
           current_period_end = NOW() + make_interval(days => $3::int),
           updated_at = NOW()
         WHERE restaurant_id = $4
         RETURNING id`,
        [pv.id, body.billingCycle, totalDays, ctx.restaurantId]
      );

      const invNum = `INV-${Date.now().toString().slice(-8)}`;
      await db.query(
        `INSERT INTO invoices (restaurant_id, subscription_id, invoice_number, amount_poisha, discount_poisha, total_poisha, status, due_date, paid_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'paid', NOW(), NOW())`,
        [ctx.restaurantId, sub.id, invNum, basePrice, discountPoisha, finalTotal]
      );

      await writeAuditLog(db, {
        restaurantId: ctx.restaurantId,
        actorUserId: ctx.userId,
        actorRole: ctx.roleCode,
        action: 'subscription.plan_changed',
        entityType: 'subscription',
        entityId: sub.id,
        afterData: { planCode: body.planCode, billingCycle: body.billingCycle, discountPoisha, finalTotal },
      });

      const { rows: [rest] } = await db.query<{ name: string; email: string | null }>(
        `SELECT name, email FROM restaurants WHERE id = $1 LIMIT 1`,
        [ctx.restaurantId]
      );
      if (rest?.email) {
        await sendSubscriptionNoticeEmail({
          restaurantId: ctx.restaurantId,
          to: rest.email,
          restaurantName: rest.name,
          planCode: body.planCode,
          billingCycle: body.billingCycle,
          amountPoisha: finalTotal,
          db,
        }).catch(() => {});
      }

      return { invoiceNumber: invNum, totalPoisha: finalTotal, discountPoisha };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
