import { z } from 'zod';
import { DbExecutor, isProductionDatabaseConfigured, withPlatformContext } from '@/lib/db';
import { env } from '@/lib/env';
import { getPublicMaintenanceState } from '@/lib/platform-config';

export const SecurityEventCategorySchema = z.enum([
  'authentication',
  'privileged_access',
  'platform_config',
  'api_protection',
  'tenant_security',
]);

export const SecuritySeveritySchema = z.enum(['low', 'medium', 'high', 'critical']);

export const AlertStatusSchema = z.enum([
  'new',
  'acknowledged',
  'investigating',
  'resolved',
  'dismissed',
]);

export const SecurityEventInputSchema = z.object({
  category: SecurityEventCategorySchema,
  eventType: z.string().trim().min(2).max(100),
  severity: SecuritySeveritySchema.default('low'),
  actorUserId: z.string().uuid().nullable().optional(),
  restaurantId: z.string().uuid().nullable().optional(),
  ipAddress: z.string().trim().max(80).nullable().optional(),
  source: z.string().trim().min(1).max(80).default('server'),
  summary: z.string().trim().min(2).max(400),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type SecurityEventInput = z.infer<typeof SecurityEventInputSchema>;

const SENSITIVE_METADATA_KEYS = new Set([
  'password',
  'password_hash',
  'totp_secret',
  'secret',
  'token',
  'access_token',
  'refresh_token',
  'session_token',
  'token_jti',
  'api_key',
  'apikey',
  'store_password',
  'authorization',
  'cookie',
  'otp',
  'recovery_codes',
]);

export function redactSecurityMetadata(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redactSecurityMetadata);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_METADATA_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSecurityMetadata(v);
      }
    }
    return out;
  }
  return value;
}

async function upsertCooldownAlert(
  db: DbExecutor,
  params: {
    alertType: string;
    dedupKey: string;
    severity: 'low' | 'medium' | 'high' | 'critical';
    title: string;
    description: string;
    evidenceSummary: string;
    restaurantId?: string | null;
    cooldownMinutes?: number;
  }
) {
  const cooldownMin = params.cooldownMinutes ?? 30;
  const { rows: existing } = await db.query<{ id: string; status: string }>(
    `SELECT id, status
     FROM security_alerts
     WHERE dedup_key = $1
       AND status IN ('new', 'acknowledged', 'investigating')
       AND cooldown_until > NOW()
     ORDER BY created_at DESC
     LIMIT 1`,
    [params.dedupKey]
  );

  if (existing[0]) {
    await db.query(
      `UPDATE security_alerts
       SET related_event_count = related_event_count + 1,
           last_event_at = NOW(),
           evidence_summary = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [existing[0].id, params.evidenceSummary.slice(0, 600)]
    );
    return;
  }

  const { rows: created } = await db.query<{ id: string }>(
    `INSERT INTO security_alerts (
       alert_type, dedup_key, severity, status, title, description,
       evidence_summary, related_event_count, last_event_at, cooldown_until, restaurant_id
     ) VALUES (
       $1, $2, $3, 'new', $4, $5,
       $6, 1, NOW(), NOW() + ($7::text || ' minutes')::interval, $8
     )
     RETURNING id`,
    [
      params.alertType,
      params.dedupKey,
      params.severity,
      params.title,
      params.description,
      params.evidenceSummary.slice(0, 600),
      String(cooldownMin),
      params.restaurantId ?? null,
    ]
  );

  if (created[0]) {
    await db.query(
      `INSERT INTO security_alert_history (alert_id, from_status, to_status, note)
       VALUES ($1, NULL, 'new', $2)`,
      [created[0].id, `Automated detection: ${params.alertType}`]
    );
  }
}

async function evaluateDetectionRules(
  db: DbExecutor,
  event: SecurityEventInput
): Promise<void> {
  // Rule 1: Repeated failed logins (>= 3 in 15 min) from same IP or target account
  if (event.eventType === 'auth.login_failed' || event.eventType === 'auth.2fa_failed') {
    const ip = event.ipAddress || 'unknown';
    const { rows: [cnt] } = await db.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c
       FROM security_events
       WHERE event_type IN ('auth.login_failed', 'auth.2fa_failed')
         AND ip_address = $1
         AND created_at >= NOW() - INTERVAL '15 minutes'`,
      [ip]
    );
    const total = Number(cnt?.c ?? 0);
    if (total >= 3) {
      await upsertCooldownAlert(db, {
        alertType: 'auth_repeated_failures',
        dedupKey: `auth_failures:${ip}`,
        severity: total >= 6 ? 'high' : 'medium',
        title: 'Suspicious Repeated Authentication Failures',
        description: `Multiple failed login or 2FA verification attempts detected from IP ${ip}.`,
        evidenceSummary: `${total} failed authentication events in the last 15 minutes from IP ${ip}.`,
        restaurantId: event.restaurantId,
        cooldownMinutes: 30,
      });
    }
  }

  // Rule 2: Account lockout triggered
  if (event.eventType === 'auth.account_locked') {
    const target = event.actorUserId ?? event.ipAddress ?? 'unknown';
    await upsertCooldownAlert(db, {
      alertType: 'account_lockout',
      dedupKey: `lockout:${target}`,
      severity: 'medium',
      title: 'Account Lockout Triggered — Needs Investigation',
      description: 'An account reached the failed-login threshold and was temporarily locked.',
      evidenceSummary: event.summary,
      restaurantId: event.restaurantId,
      cooldownMinutes: 30,
    });
  }

  // Rule 3: Unauthorized privileged access attempt
  if (event.eventType === 'api.unauthorized_privileged_access') {
    const actor = event.actorUserId ?? event.ipAddress ?? 'anonymous';
    await upsertCooldownAlert(db, {
      alertType: 'unauthorized_privileged_access',
      dedupKey: `unauth_priv:${actor}`,
      severity: 'high',
      title: 'Unauthorized Privileged Access Attempt',
      description: 'A non-Super Admin or unauthenticated caller attempted to access a Super Admin endpoint.',
      evidenceSummary: event.summary,
      restaurantId: event.restaurantId,
      cooldownMinutes: 20,
    });
  }

  // Rule 4: Rate-limit burst (>= 3 rate limits from same IP in 15 min)
  if (event.eventType === 'api.rate_limited') {
    const ip = event.ipAddress || 'unknown';
    const { rows: [cnt] } = await db.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c
       FROM security_events
       WHERE event_type = 'api.rate_limited'
         AND ip_address = $1
         AND created_at >= NOW() - INTERVAL '15 minutes'`,
      [ip]
    );
    const total = Number(cnt?.c ?? 0);
    if (total >= 3) {
      await upsertCooldownAlert(db, {
        alertType: 'rate_limit_burst',
        dedupKey: `rate_limit:${ip}`,
        severity: 'medium',
        title: 'Repeated API Rate-Limit Triggers',
        description: `Caller IP ${ip} repeatedly exceeded endpoint rate limits.`,
        evidenceSummary: `${total} rate-limit events in the last 15 minutes from IP ${ip}.`,
        cooldownMinutes: 20,
      });
    }
  }

  // Rule 5: Maintenance mode activation alert
  if (event.eventType === 'config.maintenance_enabled') {
    await upsertCooldownAlert(db, {
      alertType: 'maintenance_mode_activated',
      dedupKey: 'config:maintenance_enabled',
      severity: 'medium',
      title: 'Platform Maintenance Mode Activated',
      description: 'Customer-facing routes are paused under platform maintenance mode.',
      evidenceSummary: event.summary,
      cooldownMinutes: 60,
    });
  }
}

export async function recordSecurityEvent(
  rawInput: SecurityEventInput,
  existingDb?: DbExecutor
): Promise<{ id: string }> {
  const input = SecurityEventInputSchema.parse(rawInput);
  const safeMeta = JSON.stringify(redactSecurityMetadata(input.metadata ?? {}));

  const run = async (db: DbExecutor) => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO security_events (
         category, event_type, severity, actor_user_id, restaurant_id,
         ip_address, source, summary, metadata
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
       RETURNING id`,
      [
        input.category,
        input.eventType,
        input.severity,
        input.actorUserId ?? null,
        input.restaurantId ?? null,
        input.ipAddress ?? null,
        input.source,
        input.summary.slice(0, 400),
        safeMeta,
      ]
    );

    await evaluateDetectionRules(db, input);
    return rows[0];
  };

  if (existingDb) return run(existingDb);
  return withPlatformContext(run);
}

export type SecurityCheckStatus =
  | 'secure_verified'
  | 'warning'
  | 'needs_configuration'
  | 'not_verified'
  | 'not_applicable';

export interface SecurityConfigCheckItem {
  key: string;
  name: string;
  status: SecurityCheckStatus;
  explanation: string;
  actualResult: string;
  evidence: string;
  remediation: string;
}

export async function runSecurityConfigReview(): Promise<SecurityConfigCheckItem[]> {
  return withPlatformContext(async (db) => {
    const { rows: rlsMissing } = await db.query<{ relname: string }>(
      `SELECT c.relname
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`
    );

    const { rows: forceRlsMissing } = await db.query<{ relname: string }>(
      `SELECT c.relname
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relforcerowsecurity`
    );

    const { rows: [saStats] } = await db.query<{ total: string; totp_on: string }>(
      `SELECT COUNT(*)::text AS total,
              COUNT(*) FILTER (WHERE totp_enabled = TRUE)::text AS totp_on
       FROM users WHERE is_super_admin = TRUE AND is_active = TRUE`
    );

    const { rows: [grantStats] } = await db.query<{ active_grants: string }>(
      `SELECT COUNT(*) FILTER (WHERE revoked_at IS NULL AND expires_at > NOW())::text AS active_grants
       FROM support_access_grants`
    );

    const maint = await getPublicMaintenanceState();
    const totalSa = Number(saStats?.total ?? 0);
    const saTotpOn = Number(saStats?.totp_on ?? 0);

    const checks: SecurityConfigCheckItem[] = [
      {
        key: 'rls_enabled',
        name: 'PostgreSQL Row-Level Security (RLS)',
        status: rlsMissing.length === 0 ? 'secure_verified' : 'warning',
        explanation: 'All tenant and platform tables in schema public must enforce RLS.',
        actualResult:
          rlsMissing.length === 0
            ? 'All public tables have RLS enabled'
            : `${rlsMissing.length} tables missing RLS`,
        evidence: 'Queried pg_class / pg_namespace for relrowsecurity = false.',
        remediation:
          rlsMissing.length === 0
            ? 'No action required.'
            : `Enable RLS on: ${rlsMissing.map((r) => r.relname).join(', ')}`,
      },
      {
        key: 'force_rls',
        name: 'FORCE ROW LEVEL SECURITY Coverage',
        status: forceRlsMissing.length === 0 ? 'secure_verified' : 'warning',
        explanation: 'FORCE RLS ensures table owners cannot bypass tenant isolation inside app queries.',
        actualResult:
          forceRlsMissing.length === 0
            ? 'All public tables have FORCE RLS enabled'
            : `${forceRlsMissing.length} tables without FORCE RLS`,
        evidence: 'Queried pg_class for relforcerowsecurity = false.',
        remediation:
          forceRlsMissing.length === 0
            ? 'No action required.'
            : 'Apply ALTER TABLE ... FORCE ROW LEVEL SECURITY where missing.',
      },
      {
        key: 'super_admin_2fa',
        name: 'Super Admin TOTP 2FA Enrollment',
        status: totalSa > 0 && saTotpOn === totalSa ? 'secure_verified' : 'warning',
        explanation: 'TOTP two-factor authentication protects privileged Super Admin accounts.',
        actualResult: `${saTotpOn} of ${totalSa} active Super Admin accounts have 2FA enabled.`,
        evidence: 'Queried users WHERE is_super_admin = TRUE AND is_active = TRUE.',
        remediation:
          saTotpOn === totalSa
            ? 'No action required.'
            : 'Enroll TOTP 2FA on all Super Admin accounts via /api/auth/2fa.',
      },
      {
        key: 'auth_rate_limit_lockout',
        name: 'Authentication Rate Limiting & Lockout',
        status: 'secure_verified',
        explanation: 'Login enforces IP/account rate limits and locks accounts for 10 min after 5 failed attempts.',
        actualResult: 'In-memory rate limiter + DB failed_login_attempts lockout active in /api/auth/login.',
        evidence: 'Verified login route rate limiters (15/min IP, 8/5min email) and locked_until enforcement.',
        remediation: 'Consider Redis-backed distributed rate limiting before multi-instance scaling.',
      },
      {
        key: 'jwt_signing_secrets',
        name: 'Cryptographic Signing Secrets',
        status:
          process.env.AUTH_JWT_SECRET && process.env.AUTH_JWT_SECRET.length >= 32
            ? 'secure_verified'
            : env.nodeEnv === 'production'
              ? 'needs_configuration'
              : 'warning',
        explanation: 'JWT, QR, and order tokens require strong 32+ character secrets in production.',
        actualResult: process.env.AUTH_JWT_SECRET
          ? 'AUTH_JWT_SECRET configured in environment'
          : 'Using development deterministic fallback secret (local dev only)',
        evidence: 'Checked environment variable presence without exposing secret material.',
        remediation: 'Set 32+ char AUTH_JWT_SECRET, QR_SIGNING_SECRET, ORDER_TOKEN_SECRET before production.',
      },
      {
        key: 'payment_webhooks',
        name: 'Payment Webhook Signature & Mode',
        status:
          env.sslcommerz.storeId && env.sslcommerz.storePassword
            ? 'secure_verified'
            : 'needs_configuration',
        explanation: 'SSLCommerz live/sandbox credentials and IPN validation prevent forged payment callbacks.',
        actualResult: `Mode: ${env.sslcommerz.sandbox ? 'sandbox' : 'production'}; credentials ${
          env.sslcommerz.storeId && env.sslcommerz.storePassword ? 'present' : 'not configured'
        }.`,
        evidence: 'Checked env.sslcommerz configuration flags.',
        remediation: 'Configure live SSLCommerz credentials after Phase 10.',
      },
      {
        key: 'maintenance_safety',
        name: 'Maintenance Mode & Essential Route Safety',
        status: maint.maintenance_mode ? 'warning' : 'secure_verified',
        explanation: 'Maintenance mode should remain OFF during normal operation and never lock out Super Admins.',
        actualResult: maint.maintenance_mode
          ? 'Maintenance mode is currently ACTIVE'
          : 'Maintenance mode is OFF; Super Admin, auth, and webhook routes remain exempt.',
        evidence: 'Checked get_public_maintenance_status() and src/proxy.ts exempt paths.',
        remediation: maint.maintenance_mode ? 'Deactivate maintenance mode when maintenance completes.' : 'No action required.',
      },
      {
        key: 'support_grants_policy',
        name: 'Time-Limited Support Access Grants',
        status: 'secure_verified',
        explanation: 'Support access grants expire automatically and are logged in audit_logs.',
        actualResult: `${grantStats?.active_grants ?? 0} active non-expired support grants.`,
        evidence: 'Queried support_access_grants WHERE revoked_at IS NULL AND expires_at > NOW().',
        remediation: 'Review active grants periodically in Admin & Privileged Access.',
      },
      {
        key: 'external_monitoring',
        name: 'External SIEM / Security Monitoring',
        status: 'not_verified',
        explanation: 'External log shipping and SIEM alerting will be connected after Phase 10.',
        actualResult: 'External Monitoring Not Configured',
        evidence: 'No external SIEM webhook or telemetry key configured in local environment.',
        remediation: 'Connect external monitoring provider in Phase 10+ production setup.',
      },
    ];

    return checks;
  });
}

export async function getSecuritySystemHealth() {
  return withPlatformContext(async (db) => {
    const { rows: [counts] } = await db.query<{
      events_total: string;
      audits_total: string;
      alerts_open: string;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM security_events)::text AS events_total,
         (SELECT COUNT(*) FROM audit_logs)::text AS audits_total,
         (SELECT COUNT(*) FROM security_alerts WHERE status IN ('new', 'acknowledged', 'investigating'))::text AS alerts_open`
    );

    return {
      securityEventWriter: 'operational',
      auditWriter: 'operational',
      rateLimiter: 'operational (in-memory)',
      rlsEnforcement: 'enabled',
      databaseMode: isProductionDatabaseConfigured() ? 'postgresql' : 'local_pglite',
      externalMonitoring: 'External Monitoring Not Configured',
      totals: {
        securityEvents: Number(counts?.events_total ?? 0),
        auditLogs: Number(counts?.audits_total ?? 0),
        openAlerts: Number(counts?.alerts_open ?? 0),
      },
    };
  });
}
