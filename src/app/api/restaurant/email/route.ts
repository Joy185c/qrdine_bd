import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { rawQuery, withTenantContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';
import { getTenantEmailQuotaSnapshot } from '@/lib/email/quota';
import { resolveTenantSenderIdentity } from '@/lib/email/rules';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['settings.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const quota = await getTenantEmailQuotaSnapshot(db, ctx.restaurantId);
      const identity = await resolveTenantSenderIdentity(db, ctx.restaurantId);

      const { rows: [settings] } = await db.query(
        `SELECT * FROM tenant_email_settings WHERE restaurant_id = $1 LIMIT 1`,
        [ctx.restaurantId]
      );
      const { rows: [subscription] } = await db.query(
        `SELECT tes.*, esp.code AS plan_code, esp.name AS plan_name
         FROM tenant_email_subscriptions tes
         JOIN email_subscription_plans esp ON esp.id = tes.plan_id
         WHERE tes.restaurant_id = $1
         ORDER BY tes.created_at DESC LIMIT 1`,
        [ctx.restaurantId]
      );
      const { rows: plans } = await rawQuery(
        `SELECT id, code, name, description, service_tier, monthly_price_poisha, yearly_price_poisha,
                daily_transactional_limit, monthly_transactional_limit,
                daily_marketing_limit, monthly_marketing_limit,
                allow_custom_domain, allow_own_provider, allow_marketing, priority_queue
         FROM email_subscription_plans WHERE is_active = TRUE ORDER BY sort_order ASC`
      );
      // NEVER select credentials_encrypted to client
      const { rows: providers } = await db.query(
        `SELECT id, provider_type, display_label, sender_name, sender_address, sending_domain,
                reply_to_email, smtp_host, smtp_port, smtp_secure, smtp_username,
                verification_status, test_email_sent_at, test_email_verified_at,
                is_active, last_error, created_at, updated_at
         FROM tenant_email_providers
         WHERE restaurant_id = $1 ORDER BY created_at DESC`,
        [ctx.restaurantId]
      );
      const { rows: domains } = await db.query(
        `SELECT id, provider_id, scope, domain, dns_records, verification_status, verified_at, last_checked_at
         FROM email_domain_records WHERE restaurant_id = $1 ORDER BY created_at DESC`,
        [ctx.restaurantId]
      );
      const { rows: [stats] } = await db.query<{
        sent_count: string;
        delivered_count: string;
        queued_count: string;
        deferred_count: string;
        failed_count: string;
        bounced_count: string;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'sent')::text AS sent_count,
           COUNT(*) FILTER (WHERE status = 'delivered')::text AS delivered_count,
           COUNT(*) FILTER (WHERE status IN ('queued','processing'))::text AS queued_count,
           COUNT(*) FILTER (WHERE status = 'quota_deferred')::text AS deferred_count,
           COUNT(*) FILTER (WHERE status IN ('failed','dead_letter'))::text AS failed_count,
           COUNT(*) FILTER (WHERE status IN ('bounced','complained'))::text AS bounced_count
         FROM email_jobs WHERE restaurant_id = $1`,
        [ctx.restaurantId]
      );

      return {
        quota,
        identity,
        settings: settings ?? null,
        subscription: subscription ?? null,
        plans,
        providers,
        domains,
        stats: {
          sent: Number(stats?.sent_count ?? 0),
          delivered: Number(stats?.delivered_count ?? 0),
          queued: Number(stats?.queued_count ?? 0),
          deferred: Number(stats?.deferred_count ?? 0),
          failed: Number(stats?.failed_count ?? 0),
          bounced: Number(stats?.bounced_count ?? 0),
        },
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchEmailSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_branding'),
    senderDisplayName: z.string().max(80).optional().nullable(),
    replyToEmail: z.string().email().optional().nullable().or(z.literal('')),
    customDomain: z.string().max(120).optional().nullable(),
    senderAddress: z.string().email().optional().nullable().or(z.literal('')),
    brandAccentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().nullable().or(z.literal('')),
  }),
  z.object({
    action: z.literal('subscribe_plan'),
    planCode: z.string().min(2).max(50),
    billingCycle: z.enum(['monthly', 'yearly']).default('monthly'),
    paymentConfirmedRef: z.string().optional(),
  }),
  z.object({
    action: z.literal('cancel_subscription'),
  }),
]);

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['settings.manage', 'subscription.manage']);
    const body = PatchEmailSchema.parse(await req.json());

    const result = await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'update_branding') {
        const quota = await getTenantEmailQuotaSnapshot(db, ctx.restaurantId);
        if ((body.customDomain || body.senderAddress) && !quota.allowCustomDomain) {
          throw new DomainError('Custom sender domain/address requires a Premium email plan.', 403, 'PLAN_UPGRADE_REQUIRED');
        }
        const replyTo = body.replyToEmail?.trim() || null;
        await db.query(
          `INSERT INTO tenant_email_settings (
             restaurant_id, sender_display_name, reply_to_email, reply_to_verified,
             custom_domain, sender_address, brand_accent_color, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
           ON CONFLICT (restaurant_id) DO UPDATE SET
             sender_display_name = EXCLUDED.sender_display_name,
             reply_to_email = EXCLUDED.reply_to_email,
             reply_to_verified = CASE WHEN EXCLUDED.reply_to_email IS NOT NULL THEN TRUE ELSE FALSE END,
             custom_domain = COALESCE(EXCLUDED.custom_domain, tenant_email_settings.custom_domain),
             sender_address = COALESCE(EXCLUDED.sender_address, tenant_email_settings.sender_address),
             brand_accent_color = EXCLUDED.brand_accent_color,
             updated_at = NOW()`,
          [
            ctx.restaurantId,
            body.senderDisplayName?.trim() || null,
            replyTo,
            Boolean(replyTo),
            body.customDomain?.trim().toLowerCase() || null,
            body.senderAddress?.trim().toLowerCase() || null,
            body.brandAccentColor?.trim() || null,
          ]
        );
        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'email.settings_updated',
          entityType: 'tenant_email_settings',
          entityId: ctx.restaurantId,
        });
        return { ok: true };
      }

      if (body.action === 'cancel_subscription') {
        await db.query(
          `UPDATE tenant_email_subscriptions SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
           WHERE restaurant_id = $1 AND status IN ('active', 'grace_period')`,
          [ctx.restaurantId]
        );
        await db.query(
          `UPDATE tenant_email_settings SET service_mode = 'standard', plan_id = NULL, updated_at = NOW()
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
        return { ok: true, status: 'cancelled' };
      }

      // subscribe_plan
      const { rows: [plan] } = await rawQuery<{
        id: string;
        code: string;
        service_tier: 'standard' | 'premium_managed' | 'premium_own_provider';
        monthly_price_poisha: string;
        yearly_price_poisha: string;
      }>(
        `SELECT id, code, service_tier, monthly_price_poisha, yearly_price_poisha
         FROM email_subscription_plans WHERE code = $1 AND is_active = TRUE LIMIT 1`,
        [body.planCode]
      );
      if (!plan) throw new DomainError('Email plan not found', 404, 'PLAN_NOT_FOUND');

      const pricePoisha =
        body.billingCycle === 'yearly' ? Number(plan.yearly_price_poisha) : Number(plan.monthly_price_poisha);
      const days = body.billingCycle === 'yearly' ? 365 : 30;

      // For paid plans, create an invoice tied to existing restaurant subscription if present
      let invoiceId: string | null = null;
      if (pricePoisha > 0) {
        const { rows: [mainSub] } = await db.query<{ id: string }>(
          `SELECT id FROM subscriptions WHERE restaurant_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [ctx.restaurantId]
        );
        const invStatus = body.paymentConfirmedRef ? 'paid' : 'open';
        if (mainSub) {
          const invNum = `EML-${Date.now().toString().slice(-8)}`;
          const { rows: [inv] } = await db.query<{ id: string }>(
            `INSERT INTO invoices (
               restaurant_id, subscription_id, invoice_number, amount_poisha, discount_poisha,
               total_poisha, status, gateway_reference, due_date, paid_at
             ) VALUES ($1, $2, $3, $4, 0, $4, $5, $6, NOW(), $7)
             RETURNING id`,
            [
              ctx.restaurantId,
              mainSub.id,
              invNum,
              pricePoisha,
              invStatus,
              body.paymentConfirmedRef ?? null,
              invStatus === 'paid' ? new Date().toISOString() : null,
            ]
          );
          invoiceId = inv?.id ?? null;
        }
        // Paid plan only activates after verified payment reference or Super Admin mark-paid
        if (!body.paymentConfirmedRef) {
          return {
            ok: true,
            pendingPayment: true,
            invoiceId,
            message: 'Invoice created. Premium email activates once payment is verified.',
          };
        }
      }

      const { rows: [sub] } = await db.query<{ id: string }>(
        `INSERT INTO tenant_email_subscriptions (
           restaurant_id, plan_id, billing_cycle, status, current_period_start, current_period_end, invoice_id
         ) VALUES ($1, $2, $3, 'active', NOW(), NOW() + make_interval(days => $4::int), $5)
         RETURNING id`,
        [ctx.restaurantId, plan.id, body.billingCycle, days, invoiceId]
      );

      await db.query(
        `INSERT INTO tenant_email_settings (restaurant_id, service_mode, plan_id, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (restaurant_id) DO UPDATE SET
           service_mode = EXCLUDED.service_mode,
           plan_id = EXCLUDED.plan_id,
           updated_at = NOW()`,
        [ctx.restaurantId, plan.service_tier, plan.id]
      );

      await writeAuditLog(db, {
        restaurantId: ctx.restaurantId,
        actorUserId: ctx.userId,
        actorRole: ctx.roleCode,
        action: 'email.subscription_activated',
        entityType: 'tenant_email_subscriptions',
        entityId: sub.id,
        afterData: { planCode: plan.code, billingCycle: body.billingCycle },
      });

      return { ok: true, subscriptionId: sub.id, serviceMode: plan.service_tier };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
