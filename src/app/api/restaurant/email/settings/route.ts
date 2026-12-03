import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { rawQuery, withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { getTenantEmailQuotaSnapshot } from '@/lib/email/quota';
import { resolveTenantSenderIdentity } from '@/lib/email/rules';
import { writeAuditLog } from '@/lib/audit';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['settings.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const [quota, identity] = await Promise.all([
        getTenantEmailQuotaSnapshot(db, ctx.restaurantId),
        resolveTenantSenderIdentity(db, ctx.restaurantId),
      ]);

      const { rows: [settings] } = await db.query(
        `SELECT * FROM tenant_email_settings WHERE restaurant_id = $1 LIMIT 1`,
        [ctx.restaurantId]
      );

      const { rows: [subscription] } = await db.query(
        `SELECT tes.*, esp.code AS plan_code, esp.name AS plan_name, esp.service_tier
         FROM tenant_email_subscriptions tes
         JOIN email_subscription_plans esp ON esp.id = tes.plan_id
         WHERE tes.restaurant_id = $1
         ORDER BY tes.created_at DESC LIMIT 1`,
        [ctx.restaurantId]
      );

      const { rows: domains } = await db.query(
        `SELECT id, scope, domain, verification_status, dns_records, verified_at, last_checked_at
         FROM email_domain_records
         WHERE restaurant_id = $1
         ORDER BY created_at DESC`,
        [ctx.restaurantId]
      );

      const { rows: [stats] } = await db.query<{
        sent: string;
        delivered: string;
        failed: string;
        queued: string;
        quota_deferred: string;
        bounced: string;
        complained: string;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'sent')::text AS sent,
           COUNT(*) FILTER (WHERE status = 'delivered')::text AS delivered,
           COUNT(*) FILTER (WHERE status IN ('failed', 'dead_letter'))::text AS failed,
           COUNT(*) FILTER (WHERE status IN ('queued', 'processing'))::text AS queued,
           COUNT(*) FILTER (WHERE status = 'quota_deferred')::text AS quota_deferred,
           COUNT(*) FILTER (WHERE status = 'bounced')::text AS bounced,
           COUNT(*) FILTER (WHERE status = 'complained')::text AS complained
         FROM email_jobs
         WHERE restaurant_id = $1`,
        [ctx.restaurantId]
      );

      const { rows: recentLogs } = await db.query(
        `SELECT id, category, event_type, recipient_email, subject, provider, status, provider_message_id, error_message, created_at
         FROM email_delivery_logs
         WHERE restaurant_id = $1
         ORDER BY created_at DESC LIMIT 25`,
        [ctx.restaurantId]
      );

      const { rows: plans } = await rawQuery(
        `SELECT id, code, name, description, service_tier, monthly_price_poisha, yearly_price_poisha,
                daily_transactional_limit, monthly_transactional_limit,
                daily_marketing_limit, monthly_marketing_limit,
                allow_custom_domain, allow_own_provider, allow_marketing, priority_queue
         FROM email_subscription_plans WHERE is_active = TRUE ORDER BY sort_order ASC`
      );

      return {
        settings: settings ?? null,
        identity,
        quota,
        subscription: subscription ?? null,
        domains,
        stats: {
          sent: Number(stats?.sent ?? 0),
          delivered: Number(stats?.delivered ?? 0),
          failed: Number(stats?.failed ?? 0),
          queued: Number(stats?.queued ?? 0),
          quotaDeferred: Number(stats?.quota_deferred ?? 0),
          bounced: Number(stats?.bounced ?? 0),
          complained: Number(stats?.complained ?? 0),
        },
        recentLogs,
        plans,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchSettingsSchema = z.object({
  senderDisplayName: z.string().max(100).optional().nullable(),
  replyToEmail: z.string().email().optional().nullable().or(z.literal('')),
  customDomain: z.string().max(120).optional().nullable(),
  senderAddress: z.string().email().optional().nullable().or(z.literal('')),
  brandAccentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().nullable().or(z.literal('')),
  brandLogoUrl: z.string().max(500).optional().nullable(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['settings.manage']);
    const body = PatchSettingsSchema.parse(await req.json());

    const updated = await withTenantContext(ctx.restaurantId, async (db) => {
      const quota = await getTenantEmailQuotaSnapshot(db, ctx.restaurantId);
      if ((body.customDomain || body.senderAddress) && !quota.allowCustomDomain) {
        throw new DomainError(
          'Custom sending domain/address requires an active Premium Email plan.',
          403,
          'PREMIUM_REQUIRED'
        );
      }

      const replyTo = body.replyToEmail?.trim() || null;
      const customDomain = body.customDomain?.trim().toLowerCase() || null;
      const senderAddress = body.senderAddress?.trim().toLowerCase() || null;

      await db.query(
        `INSERT INTO tenant_email_settings (
           restaurant_id, sender_display_name, reply_to_email, reply_to_verified,
           custom_domain, sender_address, brand_accent_color, brand_logo_url, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
         ON CONFLICT (restaurant_id) DO UPDATE SET
           sender_display_name = COALESCE($2, tenant_email_settings.sender_display_name),
           reply_to_email = $3,
           reply_to_verified = $4,
           custom_domain = COALESCE($5, tenant_email_settings.custom_domain),
           sender_address = COALESCE($6, tenant_email_settings.sender_address),
           brand_accent_color = COALESCE($7, tenant_email_settings.brand_accent_color),
           brand_logo_url = COALESCE($8, tenant_email_settings.brand_logo_url),
           updated_at = NOW()`,
        [
          ctx.restaurantId,
          body.senderDisplayName?.trim() || null,
          replyTo,
          Boolean(replyTo),
          customDomain,
          senderAddress,
          body.brandAccentColor?.trim() || null,
          body.brandLogoUrl?.trim() || null,
        ]
      );

      if (customDomain) {
        await db.query(
          `INSERT INTO email_domain_records (restaurant_id, scope, domain, verification_status)
           VALUES ($1, 'premium_managed', $2, 'pending')
           ON CONFLICT DO NOTHING`,
          [ctx.restaurantId, customDomain]
        );
      }

      await writeAuditLog(db, {
        restaurantId: ctx.restaurantId,
        actorUserId: ctx.userId,
        actorRole: ctx.roleCode,
        action: 'email.settings_updated',
        entityType: 'tenant_email_settings',
        entityId: ctx.restaurantId,
        afterData: {
          senderDisplayName: body.senderDisplayName ?? null,
          replyToEmail: replyTo,
          customDomain,
        },
      });

      const { rows: [row] } = await db.query(
        `SELECT * FROM tenant_email_settings WHERE restaurant_id = $1 LIMIT 1`,
        [ctx.restaurantId]
      );
      return row;
    });

    return NextResponse.json({ ok: true, settings: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
