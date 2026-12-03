import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { rawQuery, withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';

const SubscriptionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('subscribe'),
    planCode: z.string().min(2).max(40),
    billingCycle: z.enum(['monthly', 'yearly']).default('monthly'),
  }),
  z.object({
    action: z.literal('cancel'),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['subscription.manage']);
    const body = SubscriptionSchema.parse(await req.json());

    const result = await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'cancel') {
        await db.query(
          `UPDATE tenant_email_subscriptions
           SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
           WHERE restaurant_id = $1 AND status IN ('active', 'grace_period')`,
          [ctx.restaurantId]
        );
        await db.query(
          `UPDATE tenant_email_settings
           SET service_mode = 'standard', updated_at = NOW()
           WHERE restaurant_id = $1`,
          [ctx.restaurantId]
        );
        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'email.subscription_cancelled',
          entityType: 'tenant_email_subscriptions',
          entityId: ctx.restaurantId,
        });
        return { status: 'cancelled' };
      }

      const { rows: [plan] } = await rawQuery<{
        id: string;
        code: string;
        name: string;
        service_tier: 'standard' | 'premium_managed' | 'premium_own_provider';
        monthly_price_poisha: string;
        yearly_price_poisha: string;
      }>(
        `SELECT id, code, name, service_tier, monthly_price_poisha, yearly_price_poisha
         FROM email_subscription_plans WHERE code = $1 AND is_active = TRUE LIMIT 1`,
        [body.planCode.trim().toLowerCase()]
      );
      if (!plan) throw new DomainError('Email plan not found.', 404, 'EMAIL_PLAN_NOT_FOUND');

      const price = Number(body.billingCycle === 'yearly' ? plan.yearly_price_poisha : plan.monthly_price_poisha);
      const days = body.billingCycle === 'yearly' ? 365 : 30;

      // Never activate paid plans without verified payment; free plans activate immediately,
      // paid plans create a pending invoice in the existing billing system.
      if (price === 0) {
        const { rows: [sub] } = await db.query<{ id: string }>(
          `INSERT INTO tenant_email_subscriptions (restaurant_id, plan_id, billing_cycle, status, current_period_end)
           VALUES ($1, $2, $3, 'active', NOW() + make_interval(days => $4::int))
           RETURNING id`,
          [ctx.restaurantId, plan.id, body.billingCycle, days]
        );
        await db.query(
          `INSERT INTO tenant_email_settings (restaurant_id, service_mode, plan_id, updated_at)
           VALUES ($1, $2, $3, NOW())
           ON CONFLICT (restaurant_id) DO UPDATE SET service_mode = $2, plan_id = $3, updated_at = NOW()`,
          [ctx.restaurantId, plan.service_tier, plan.id]
        );
        return { activated: true, subscriptionId: sub.id, invoiceStatus: 'none' };
      }

      const { rows: [coreSub] } = await db.query<{ id: string }>(
        `SELECT id FROM subscriptions WHERE restaurant_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [ctx.restaurantId]
      );
      if (!coreSub) {
        throw new DomainError('Base restaurant subscription record not found.', 409, 'BASE_SUBSCRIPTION_MISSING');
      }

      const invNum = `EML-${Date.now().toString().slice(-8)}`;
      const { rows: [inv] } = await db.query<{ id: string }>(
        `INSERT INTO invoices (
           restaurant_id, subscription_id, invoice_number, amount_poisha, discount_poisha,
           total_poisha, status, due_date, notes
         ) VALUES ($1, $2, $3, $4, 0, $4, 'pending', NOW() + INTERVAL '7 days', $5)
         RETURNING id`,
        [ctx.restaurantId, coreSub.id, invNum, price, `Email Plan: ${plan.code} (${body.billingCycle})`]
      );

      await writeAuditLog(db, {
        restaurantId: ctx.restaurantId,
        actorUserId: ctx.userId,
        actorRole: ctx.roleCode,
        action: 'email.upgrade_invoice_created',
        entityType: 'invoices',
        entityId: inv.id,
        afterData: { planCode: plan.code, billingCycle: body.billingCycle, totalPoisha: price },
      });

      return {
        activated: false,
        requiresPaymentVerification: true,
        invoiceId: inv.id,
        invoiceNumber: invNum,
        totalPoisha: price,
        message: 'Upgrade invoice created. Premium Email entitlement activates automatically once payment is verified.',
      };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
