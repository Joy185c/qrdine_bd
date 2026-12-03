import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContextNoBootstrap } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { encryptProviderCredentials, maskSecret } from '@/lib/email/providers/crypto';
import { resolveCentralEmailProvider } from '@/lib/email/providers/registry';
import { processEmailQueueBatch } from '@/lib/email/queue';
import { writeAuditLog } from '@/lib/audit';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const statusFilter = req.nextUrl.searchParams.get('status') || '';
    const categoryFilter = req.nextUrl.searchParams.get('category') || '';
    const search = (req.nextUrl.searchParams.get('q') || '').trim().toLowerCase();

    const data = await withPlatformContextNoBootstrap(async (db) => {
      const { rows: [stats] } = await db.query<{
        total: string;
        transactional: string;
        marketing: string;
        queued: string;
        quota_deferred: string;
        sent: string;
        delivered: string;
        failed: string;
        bounced: string;
        complained: string;
        dead_letter: string;
      }>(
        `SELECT
           COUNT(*)::text AS total,
           COUNT(*) FILTER (WHERE category = 'transactional')::text AS transactional,
           COUNT(*) FILTER (WHERE category = 'marketing')::text AS marketing,
           COUNT(*) FILTER (WHERE status IN ('queued', 'processing'))::text AS queued,
           COUNT(*) FILTER (WHERE status = 'quota_deferred')::text AS quota_deferred,
           COUNT(*) FILTER (WHERE status = 'sent')::text AS sent,
           COUNT(*) FILTER (WHERE status = 'delivered')::text AS delivered,
           COUNT(*) FILTER (WHERE status = 'failed')::text AS failed,
           COUNT(*) FILTER (WHERE status = 'bounced')::text AS bounced,
           COUNT(*) FILTER (WHERE status = 'complained')::text AS complained,
           COUNT(*) FILTER (WHERE status = 'dead_letter')::text AS dead_letter
         FROM email_jobs`
      );

      const { rows: [cfg] } = await db.query<{
        central_provider: string;
        central_api_key_encrypted: string | null;
        central_domain: string;
        central_sender_address: string;
        central_domain_status: string;
        central_dns_records: unknown;
        global_daily_limit: number;
        global_monthly_limit: number;
        reserved_transactional_pct: number;
        marketing_daily_limit: number;
        usage_alert_threshold_pct: number;
        provider_health_status: string;
        last_health_check_at: string | null;
      }>(`SELECT * FROM platform_email_config WHERE id = 'global' LIMIT 1`);

      const { rows: plans } = await db.query(
        `SELECT * FROM email_subscription_plans ORDER BY sort_order ASC`
      );

      const { rows: tenantProviders } = await db.query<{
        id: string;
        restaurant_id: string;
        restaurant_name: string;
        provider_type: string;
        display_label: string;
        sender_address: string;
        sending_domain: string;
        verification_status: string;
        is_active: boolean;
        last_error: string | null;
        created_at: string;
      }>(
        `SELECT p.id, p.restaurant_id, r.name AS restaurant_name, p.provider_type,
                p.display_label, p.sender_address, p.sending_domain,
                p.verification_status, p.is_active, p.last_error, p.created_at
         FROM tenant_email_providers p
         JOIN restaurants r ON r.id = p.restaurant_id
         ORDER BY p.created_at DESC LIMIT 100`
      );

      const { rows: domains } = await db.query(
        `SELECT d.*, r.name AS restaurant_name
         FROM email_domain_records d
         LEFT JOIN restaurants r ON r.id = d.restaurant_id
         ORDER BY d.created_at DESC LIMIT 100`
      );

      const conditions: string[] = [];
      const params: unknown[] = [];
      if (statusFilter) {
        params.push(statusFilter);
        conditions.push(`j.status = $${params.length}`);
      }
      if (categoryFilter) {
        params.push(categoryFilter);
        conditions.push(`j.category = $${params.length}`);
      }
      if (search) {
        params.push(`%${search}%`);
        conditions.push(`(LOWER(j.recipient_email) LIKE $${params.length} OR LOWER(j.subject) LIKE $${params.length} OR LOWER(r.name) LIKE $${params.length})`);
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const { rows: jobs } = await db.query(
        `SELECT j.id, j.restaurant_id, r.name AS restaurant_name, j.category, j.event_type,
                j.provider_scope, j.recipient_email, j.subject, j.status, j.attempts,
                j.provider_message_id, j.last_error, j.created_at, j.sent_at
         FROM email_jobs j
         JOIN restaurants r ON r.id = j.restaurant_id
         ${whereClause}
         ORDER BY j.created_at DESC LIMIT 80`,
        params
      );

      return {
        overview: {
          total: Number(stats?.total ?? 0),
          transactional: Number(stats?.transactional ?? 0),
          marketing: Number(stats?.marketing ?? 0),
          queued: Number(stats?.queued ?? 0),
          quotaDeferred: Number(stats?.quota_deferred ?? 0),
          sent: Number(stats?.sent ?? 0),
          delivered: Number(stats?.delivered ?? 0),
          failed: Number(stats?.failed ?? 0),
          bounced: Number(stats?.bounced ?? 0),
          complained: Number(stats?.complained ?? 0),
          deadLetter: Number(stats?.dead_letter ?? 0),
        },
        platformConfig: cfg
          ? {
              central_provider: cfg.central_provider,
              hasCentralApiKey: Boolean(cfg.central_api_key_encrypted),
              centralApiKeyMasked: cfg.central_api_key_encrypted ? maskSecret('configured') : '',
              central_domain: cfg.central_domain,
              central_sender_address: cfg.central_sender_address,
              central_domain_status: cfg.central_domain_status,
              central_dns_records: cfg.central_dns_records,
              global_daily_limit: cfg.global_daily_limit,
              global_monthly_limit: cfg.global_monthly_limit,
              reserved_transactional_pct: cfg.reserved_transactional_pct,
              marketing_daily_limit: cfg.marketing_daily_limit,
              usage_alert_threshold_pct: cfg.usage_alert_threshold_pct,
              provider_health_status: cfg.provider_health_status,
              last_health_check_at: cfg.last_health_check_at,
            }
          : null,
        plans,
        tenantProviders,
        domains,
        jobs,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const SuperAdminEmailActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_platform_config'),
    centralProvider: z.enum(['resend', 'smtp', 'disabled']),
    centralApiKey: z.string().optional(),
    centralDomain: z.string().min(3).max(120),
    centralSenderAddress: z.string().email(),
    globalDailyLimit: z.number().int().min(0),
    globalMonthlyLimit: z.number().int().min(0),
    reservedTransactionalPct: z.number().int().min(10).max(100),
    marketingDailyLimit: z.number().int().min(0),
    usageAlertThresholdPct: z.number().int().min(10).max(100),
  }),
  z.object({
    action: z.literal('test_central_connection'),
  }),
  z.object({
    action: z.literal('update_plan'),
    planId: z.string().uuid(),
    monthlyPricePoisha: z.number().int().min(0),
    yearlyPricePoisha: z.number().int().min(0),
    dailyTransactionalLimit: z.number().int().min(0),
    monthlyTransactionalLimit: z.number().int().min(0),
    dailyMarketingLimit: z.number().int().min(0),
    monthlyMarketingLimit: z.number().int().min(0),
    isActive: z.boolean(),
  }),
  z.object({
    action: z.literal('toggle_tenant_provider'),
    providerId: z.string().uuid(),
    isActive: z.boolean(),
  }),
  z.object({
    action: z.literal('verify_domain'),
    domainId: z.string().uuid(),
    status: z.enum(['verified', 'failed', 'pending']),
  }),
  z.object({
    action: z.literal('retry_job'),
    jobId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('drain_queue'),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = SuperAdminEmailActionSchema.parse(await req.json());

    const result = await withPlatformContextNoBootstrap(async (db) => {
      if (body.action === 'update_platform_config') {
        const encryptedKey = body.centralApiKey?.trim()
          ? encryptProviderCredentials({ apiKey: body.centralApiKey.trim() })
          : null;

        await db.query(
          `UPDATE platform_email_config SET
             central_provider = $1,
             central_api_key_encrypted = COALESCE($2, central_api_key_encrypted),
             central_domain = $3,
             central_sender_address = $4,
             global_daily_limit = $5,
             global_monthly_limit = $6,
             reserved_transactional_pct = $7,
             marketing_daily_limit = $8,
             usage_alert_threshold_pct = $9,
             updated_by_user_id = $10,
             updated_at = NOW()
           WHERE id = 'global'`,
          [
            body.centralProvider,
            encryptedKey,
            body.centralDomain.trim().toLowerCase(),
            body.centralSenderAddress.trim().toLowerCase(),
            body.globalDailyLimit,
            body.globalMonthlyLimit,
            body.reservedTransactionalPct,
            body.marketingDailyLimit,
            body.usageAlertThresholdPct,
            ctx.userId,
          ]
        );
        await writeAuditLog(db, {
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.email_platform_config_updated',
          entityType: 'platform_email_config',
          entityId: 'global',
        });
        return { message: 'Platform email configuration updated.' };
      }

      if (body.action === 'test_central_connection') {
        const resolved = await resolveCentralEmailProvider(db);
        const val = await resolved.adapter.validateCredentials();
        const { rows: [cfg] } = await db.query<{ central_domain: string }>(
          `SELECT central_domain FROM platform_email_config WHERE id = 'global'`
        );
        const dom = await resolved.adapter.getDomainStatus(cfg?.central_domain ?? 'notify.qrdine.com');

        await db.query(
          `UPDATE platform_email_config SET
             central_domain_status = $1,
             central_dns_records = $2::jsonb,
             provider_health_status = $3,
             last_health_check_at = NOW(),
             updated_at = NOW()
           WHERE id = 'global'`,
          [
            dom.status,
            JSON.stringify(dom.dnsRecords),
            val.valid ? 'healthy' : 'degraded',
          ]
        );
        return {
          valid: val.valid,
          isSimulated: resolved.isSimulated,
          domainStatus: dom.status,
          message: `${val.message}${resolved.isSimulated ? ' (Simulation mode — live Resend key not configured)' : ''}`,
        };
      }

      if (body.action === 'update_plan') {
        await db.query(
          `UPDATE email_subscription_plans SET
             monthly_price_poisha = $2,
             yearly_price_poisha = $3,
             daily_transactional_limit = $4,
             monthly_transactional_limit = $5,
             daily_marketing_limit = $6,
             monthly_marketing_limit = $7,
             is_active = $8,
             updated_at = NOW()
           WHERE id = $1`,
          [
            body.planId,
            body.monthlyPricePoisha,
            body.yearlyPricePoisha,
            body.dailyTransactionalLimit,
            body.monthlyTransactionalLimit,
            body.dailyMarketingLimit,
            body.monthlyMarketingLimit,
            body.isActive,
          ]
        );
        return { message: 'Email subscription plan updated.' };
      }

      if (body.action === 'toggle_tenant_provider') {
        const { rows: [prov] } = await db.query<{ restaurant_id: string }>(
          `UPDATE tenant_email_providers SET is_active = $2, updated_at = NOW()
           WHERE id = $1 RETURNING restaurant_id`,
          [body.providerId, body.isActive]
        );
        if (!prov) throw new DomainError('Tenant provider not found', 404, 'NOT_FOUND');
        await writeAuditLog(db, {
          restaurantId: prov.restaurant_id,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.tenant_email_provider_toggled',
          entityType: 'tenant_email_providers',
          entityId: body.providerId,
          afterData: { isActive: body.isActive },
        });
        return { message: `Provider ${body.isActive ? 'activated' : 'deactivated'}.` };
      }

      if (body.action === 'verify_domain') {
        await db.query(
          `UPDATE email_domain_records SET
             verification_status = $2,
             verified_at = CASE WHEN $2 = 'verified' THEN NOW() ELSE verified_at END,
             last_checked_at = NOW(),
             updated_at = NOW()
           WHERE id = $1`,
          [body.domainId, body.status]
        );
        return { message: `Domain marked ${body.status}.` };
      }

      if (body.action === 'retry_job') {
        await db.query(
          `UPDATE email_jobs SET status = 'queued', next_attempt_at = NOW(), attempts = 0, updated_at = NOW() WHERE id = $1`,
          [body.jobId]
        );
        const batch = await processEmailQueueBatch(db, { batchSize: 10 });
        return { message: 'Job re-queued and processed.', batch };
      }

      const batch = await processEmailQueueBatch(db, { batchSize: 50 });
      return { message: `Processed ${batch.processed} jobs (${batch.sent} sent).`, batch };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
