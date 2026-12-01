import { NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';
import { getSecuritySystemHealth, runSecurityConfigReview } from '@/lib/security-center';

export async function GET() {
  try {
    await requireSuperAdmin();

    const [dbStats, configChecks, systemHealth] = await Promise.all([
      withPlatformContext(async (db) => {
        const { rows: [m] } = await db.query<{
          failed_logins_24h: string;
          privileged_logins_24h: string;
          locked_accounts: string;
          super_admin_actions_24h: string;
          active_support_grants: string;
          rate_limit_events_24h: string;
          unauthorized_attempts_24h: string;
          open_alerts: string;
          critical_high_alerts: string;
          audit_events_24h: string;
        }>(`
          SELECT
            (SELECT COUNT(*) FROM security_events WHERE event_type IN ('auth.login_failed','auth.2fa_failed') AND created_at >= NOW() - INTERVAL '24 hours')::text AS failed_logins_24h,
            (SELECT COUNT(*) FROM security_events WHERE event_type = 'auth.privileged_login' AND created_at >= NOW() - INTERVAL '24 hours')::text AS privileged_logins_24h,
            (SELECT COUNT(*) FROM users WHERE locked_until IS NOT NULL AND locked_until > NOW())::text AS locked_accounts,
            (SELECT COUNT(*) FROM audit_logs WHERE actor_role = 'super_admin' AND created_at >= NOW() - INTERVAL '24 hours')::text AS super_admin_actions_24h,
            (SELECT COUNT(*) FROM support_access_grants WHERE revoked_at IS NULL AND expires_at > NOW())::text AS active_support_grants,
            (SELECT COUNT(*) FROM security_events WHERE event_type = 'api.rate_limited' AND created_at >= NOW() - INTERVAL '24 hours')::text AS rate_limit_events_24h,
            (SELECT COUNT(*) FROM security_events WHERE event_type = 'api.unauthorized_privileged_access' AND created_at >= NOW() - INTERVAL '24 hours')::text AS unauthorized_attempts_24h,
            (SELECT COUNT(*) FROM security_alerts WHERE status IN ('new','acknowledged','investigating'))::text AS open_alerts,
            (SELECT COUNT(*) FROM security_alerts WHERE status IN ('new','acknowledged','investigating') AND severity IN ('high','critical'))::text AS critical_high_alerts,
            (SELECT COUNT(*) FROM audit_logs WHERE created_at >= NOW() - INTERVAL '24 hours')::text AS audit_events_24h
        `);

        const { rows: recentEvents } = await db.query(
          `SELECT se.id, se.category, se.event_type, se.severity, se.ip_address, se.source, se.summary, se.created_at,
                  u.email AS actor_email, r.name AS restaurant_name
           FROM security_events se
           LEFT JOIN users u ON u.id = se.actor_user_id
           LEFT JOIN restaurants r ON r.id = se.restaurant_id
           ORDER BY se.created_at DESC
           LIMIT 10`
        );

        const { rows: activeAlerts } = await db.query(
          `SELECT sa.id, sa.alert_type, sa.severity, sa.status, sa.title, sa.related_event_count,
                  sa.last_event_at, sa.created_at, r.name AS restaurant_name
           FROM security_alerts sa
           LEFT JOIN restaurants r ON r.id = sa.restaurant_id
           WHERE sa.status IN ('new','acknowledged','investigating')
           ORDER BY CASE sa.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, sa.created_at DESC
           LIMIT 8`
        );

        return {
          metrics: {
            failedLogins24h: Number(m.failed_logins_24h),
            privilegedLogins24h: Number(m.privileged_logins_24h),
            lockedAccounts: Number(m.locked_accounts),
            superAdminActions24h: Number(m.super_admin_actions_24h),
            activeSupportGrants: Number(m.active_support_grants),
            rateLimitEvents24h: Number(m.rate_limit_events_24h),
            unauthorizedAttempts24h: Number(m.unauthorized_attempts_24h),
            openAlerts: Number(m.open_alerts),
            criticalHighAlerts: Number(m.critical_high_alerts),
            auditEvents24h: Number(m.audit_events_24h),
          },
          recentEvents,
          activeAlerts,
        };
      }),
      runSecurityConfigReview(),
      getSecuritySystemHealth(),
    ]);

    const configWarnings = configChecks.filter(
      (c) => c.status === 'warning' || c.status === 'needs_configuration'
    ).length;

    return NextResponse.json({
      ...dbStats,
      configWarnings,
      configChecks,
      systemHealth,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
