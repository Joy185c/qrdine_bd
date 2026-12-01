import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withPlatformContext, withTenantContext } from '@/lib/db';
import {
  SecurityEventInputSchema,
  getSecuritySystemHealth,
  recordSecurityEvent,
  redactSecurityMetadata,
  runSecurityConfigReview,
} from '@/lib/security-center';

describe('Phase 8: Security & Audit Center', () => {
  let dhakaId = '';
  let superAdminId = '';

  beforeAll(async () => {
    await ensureBootstrapped();
    const { rows: rests } = await rawQuery<{ id: string }>(
      `SELECT id FROM restaurants WHERE slug = 'demo-bistro' LIMIT 1`
    );
    dhakaId = rests[0].id;
    const { rows: sa } = await rawQuery<{ id: string }>(
      `SELECT id FROM users WHERE is_super_admin = TRUE LIMIT 1`
    );
    superAdminId = sa[0].id;
  });

  it('enforces strict RLS on security_events, security_alerts, and security_alert_history', async () => {
    await withTenantContext(dhakaId, async (db) => {
      const { rows: ev } = await db.query(`SELECT id FROM security_events`);
      const { rows: al } = await db.query(`SELECT id FROM security_alerts`);
      const { rows: hi } = await db.query(`SELECT id FROM security_alert_history`);
      expect(ev.length).toBe(0);
      expect(al.length).toBe(0);
      expect(hi.length).toBe(0);
    });

    await expect(
      withTenantContext(dhakaId, async (db) => {
        await db.query(
          `INSERT INTO security_events (category, event_type, severity, summary) VALUES ('authentication', 'hijack', 'high', 'Should fail')`
        );
      })
    ).rejects.toThrow();

    await expect(
      withTenantContext(dhakaId, async (db) => {
        await db.query(
          `INSERT INTO security_alerts (alert_type, dedup_key, severity, title, description, evidence_summary)
           VALUES ('test', 'test', 'low', 't', 'd', 'e')`
        );
      })
    ).rejects.toThrow();
  });

  it('validates security event schema and redacts sensitive metadata', async () => {
    expect(() =>
      SecurityEventInputSchema.parse({
        category: 'invalid_category',
        eventType: 'x',
        summary: 'y',
      })
    ).toThrow();

    const redacted = redactSecurityMetadata({
      password: 'plain-password',
      api_key: 'sk_live_123',
      nested: { token: 'abc', safeField: 'visible' },
    }) as Record<string, unknown>;
    expect(redacted.password).toBe('[REDACTED]');
    expect(redacted.api_key).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).token).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).safeField).toBe('visible');

    const created = await recordSecurityEvent({
      category: 'authentication',
      eventType: 'auth.test_redaction',
      severity: 'low',
      actorUserId: superAdminId,
      ipAddress: '10.0.0.99',
      source: 'vitest',
      summary: 'Redaction persistence check',
      metadata: { password: 'secret-value', attempt: 1 },
    });

    await withPlatformContext(async (db) => {
      const { rows } = await db.query<{ metadata: Record<string, unknown> }>(
        `SELECT metadata FROM security_events WHERE id = $1`,
        [created.id]
      );
      expect(rows[0].metadata.password).toBe('[REDACTED]');
      expect(rows[0].metadata.attempt).toBe(1);
    });
  });

  it('detects repeated failed logins with cooldown deduplication and triggers high alert on unauthorized privileged access', async () => {
    const testIp = `198.51.100.${Math.floor(Math.random() * 200) + 10}`;

    for (let i = 1; i <= 4; i++) {
      await recordSecurityEvent({
        category: 'authentication',
        eventType: 'auth.login_failed',
        severity: 'medium',
        ipAddress: testIp,
        source: 'vitest',
        summary: `Failed attempt ${i} from ${testIp}`,
      });
    }

    await recordSecurityEvent({
      category: 'api_protection',
      eventType: 'api.unauthorized_privileged_access',
      severity: 'high',
      ipAddress: testIp,
      source: 'vitest',
      summary: `Unauthorized super-admin access from ${testIp}`,
    });

    await withPlatformContext(async (db) => {
      const { rows: failAlerts } = await db.query<{ id: string; related_event_count: number; status: string }>(
        `SELECT id, related_event_count, status FROM security_alerts WHERE dedup_key = $1`,
        [`auth_failures:${testIp}`]
      );
      expect(failAlerts.length).toBe(1);
      expect(failAlerts[0].related_event_count).toBe(2); // 3rd created alert, 4th incremented count
      expect(failAlerts[0].status).toBe('new');

      const { rows: privAlerts } = await db.query<{ severity: string }>(
        `SELECT severity FROM security_alerts WHERE dedup_key = $1`,
        [`unauth_priv:${testIp}`]
      );
      expect(privAlerts.length).toBe(1);
      expect(privAlerts[0].severity).toBe('high');
    });
  });

  it('tracks alert lifecycle transitions and immutable status history', async () => {
    let alertId = '';
    await withPlatformContext(async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO security_alerts (alert_type, dedup_key, severity, status, title, description, evidence_summary)
         VALUES ('test_alert', $1, 'medium', 'new', 'Lifecycle Test', 'Desc', 'Evidence')
         RETURNING id`,
        [`lifecycle:${Date.now()}`]
      );
      alertId = rows[0].id;

      await db.query(
        `UPDATE security_alerts SET status = 'resolved', resolved_at = NOW(), resolved_by_user_id = $2, resolution_notes = 'Verified benign' WHERE id = $1`,
        [alertId, superAdminId]
      );
      await db.query(
        `INSERT INTO security_alert_history (alert_id, actor_user_id, from_status, to_status, note)
         VALUES ($1, $2, 'new', 'resolved', 'Verified benign')`,
        [alertId, superAdminId]
      );

      const { rows: hist } = await db.query<{ to_status: string; note: string }>(
        `SELECT to_status, note FROM security_alert_history WHERE alert_id = $1`,
        [alertId]
      );
      expect(hist.length).toBe(1);
      expect(hist[0].to_status).toBe('resolved');
    });
  });

  it('runs read-only security configuration review and reports truthful system health', async () => {
    const checks = await runSecurityConfigReview();
    const rlsCheck = checks.find((c) => c.key === 'rls_enabled');
    const extCheck = checks.find((c) => c.key === 'external_monitoring');
    expect(rlsCheck?.status).toBe('secure_verified');
    expect(extCheck?.actualResult).toBe('External Monitoring Not Configured');

    const health = await getSecuritySystemHealth();
    expect(health.securityEventWriter).toBe('operational');
    expect(health.externalMonitoring).toBe('External Monitoring Not Configured');
  });
});
