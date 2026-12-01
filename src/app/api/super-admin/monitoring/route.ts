import { NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { getDbEngineName, isProductionDatabaseConfigured, withPlatformContext } from '@/lib/db';
import { env } from '@/lib/env';
import { getEmailProviderStatus } from '@/lib/email/mailer';
import { realtimeBus } from '@/lib/realtime/bus';
import { handleApiError } from '@/lib/api-helpers';

export async function GET() {
  try {
    await requireSuperAdmin();

    const data = await withPlatformContext(async (db) => {
      const { rows: [counts] } = await db.query<{
        failed_payments_24h: string;
        reconciliation_needed: string;
        failed_emails_24h: string;
        failed_webhooks_24h: string;
        locked_accounts: string;
        overdue_orders: string;
      }>(`
        SELECT
          (SELECT COUNT(*) FROM payments WHERE status = 'failed' AND created_at >= NOW() - INTERVAL '24 hours')::text AS failed_payments_24h,
          (SELECT COUNT(*) FROM payments WHERE needs_reconciliation = TRUE)::text AS reconciliation_needed,
          (SELECT COUNT(*) FROM email_delivery_logs WHERE status = 'failed' AND created_at >= NOW() - INTERVAL '24 hours')::text AS failed_emails_24h,
          (SELECT COUNT(*) FROM payment_webhook_events WHERE (processing_status = 'failed' OR signature_valid = FALSE) AND created_at >= NOW() - INTERVAL '24 hours')::text AS failed_webhooks_24h,
          (SELECT COUNT(*) FROM users WHERE locked_until IS NOT NULL AND locked_until > NOW())::text AS locked_accounts,
          (SELECT COUNT(*) FROM orders WHERE status IN ('accepted','preparing','delayed') AND estimated_ready_at < NOW() - INTERVAL '15 minutes')::text AS overdue_orders
      `);

      const { rows: migRows } = await db.query<{ filename: string }>(
        `SELECT filename FROM schema_migrations ORDER BY filename DESC LIMIT 1`
      );

      const { rows: recentFailedEmails } = await db.query(
        `SELECT id, recipient_email, template_code, provider, error_message, created_at
         FROM email_delivery_logs
         WHERE status = 'failed'
         ORDER BY created_at DESC LIMIT 15`
      );

      const { rows: recentFailedWebhooks } = await db.query(
        `SELECT pwe.id, pwe.provider, pwe.external_event_id, pwe.signature_valid, pwe.processing_status,
                pwe.error_message, pwe.created_at, r.name AS restaurant_name
         FROM payment_webhook_events pwe
         LEFT JOIN restaurants r ON r.id = pwe.restaurant_id
         WHERE pwe.processing_status = 'failed' OR pwe.signature_valid = FALSE
         ORDER BY pwe.created_at DESC LIMIT 15`
      );

      const { rows: reconciliationPayments } = await db.query(
        `SELECT p.id, p.order_id, p.amount_poisha, p.method, p.status, p.reconciliation_note,
                p.updated_at, r.name AS restaurant_name, o.token_number
         FROM payments p
         JOIN restaurants r ON r.id = p.restaurant_id
         JOIN orders o ON o.id = p.order_id
         WHERE p.needs_reconciliation = TRUE
         ORDER BY p.updated_at DESC LIMIT 20`
      );

      const emailStatus = getEmailProviderStatus();

      return {
        health: {
          dbEngine: getDbEngineName(),
          productionDbReady: isProductionDatabaseConfigured(),
          migrationVersion: migRows[0]?.filename ?? 'unknown',
          emailProvider: emailStatus.provider,
          emailConfigured: emailStatus.configured,
          paymentGatewayMode: env.sslcommerz.sandbox ? 'sandbox' : 'live',
          paymentCredentialsConfigured: Boolean(env.sslcommerz.storeId && env.sslcommerz.storePassword),
          realtime: realtimeBus.getStats(),
          uptimeSeconds: Math.round(process.uptime()),
        },
        alerts: {
          failedPayments24h: Number(counts.failed_payments_24h),
          reconciliationNeeded: Number(counts.reconciliation_needed),
          failedEmails24h: Number(counts.failed_emails_24h),
          failedWebhooks24h: Number(counts.failed_webhooks_24h),
          lockedAccounts: Number(counts.locked_accounts),
          overdueOrders: Number(counts.overdue_orders),
        },
        recentFailedEmails,
        recentFailedWebhooks,
        reconciliationPayments,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
