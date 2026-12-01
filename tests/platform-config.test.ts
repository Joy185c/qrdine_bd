import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withPlatformContext, withTenantContext } from '@/lib/db';
import {
  DEFAULT_PLATFORM_SETTINGS,
  DefaultsLimitsSchema,
  GeneralSettingsSchema,
  getIntegrationStatuses,
  getPlatformFeatureFlags,
  getPlatformSettings,
  getPublicMaintenanceState,
  isPlatformModuleEnabled,
  maskSecret,
  runIntegrationCheck,
} from '@/lib/platform-config';
import { fetchTenantEntitlements } from '@/lib/entitlements';
import { writeAuditLog } from '@/lib/audit';
import { getEmailProviderStatus, sendTransactionalEmail } from '@/lib/email/mailer';

describe('Phase 7: Platform Configuration & Control', () => {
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

  it('enforces strict RLS on platform_settings, platform_feature_flags, and platform_integrations', async () => {
    await withTenantContext(dhakaId, async (db) => {
      const { rows: s } = await db.query(`SELECT id FROM platform_settings`);
      const { rows: f } = await db.query(`SELECT code FROM platform_feature_flags`);
      const { rows: i } = await db.query(`SELECT code FROM platform_integrations`);
      expect(s.length).toBe(0);
      expect(f.length).toBe(0);
      expect(i.length).toBe(0);
    });

    await withTenantContext(dhakaId, async (db) => {
      const upd = await db.query(`UPDATE platform_settings SET platform_name = 'Hijacked' WHERE id = 'global'`);
      expect(upd.rowCount).toBe(0);
    });

    await expect(
      withTenantContext(dhakaId, async (db) => {
        await db.query(`INSERT INTO platform_feature_flags (code, name, description, category) VALUES ('evil', 'Evil', 'x', 'core')`);
      })
    ).rejects.toThrow();
  });

  it('validates and persists general settings and limits without overriding tenant plan entitlements', async () => {
    // Invalid general settings rejected
    expect(() =>
      GeneralSettingsSchema.parse({
        ...DEFAULT_PLATFORM_SETTINGS,
        support_email: 'not-an-email',
      })
    ).toThrow();

    // Out-of-range numeric limits rejected
    expect(() =>
      DefaultsLimitsSchema.parse({
        ...DEFAULT_PLATFORM_SETTINGS,
        default_trial_days: 999,
      })
    ).toThrow();

    const before = await getPlatformSettings();
    try {
      await withPlatformContext(async (db) => {
        await db.query(
          `UPDATE platform_settings SET platform_name = 'QR Dine Pilot', default_trial_days = 21, updated_by_user_id = $1 WHERE id = 'global'`,
          [superAdminId]
        );
      });

      const after = await getPlatformSettings();
      expect(after.platform_name).toBe('QR Dine Pilot');
      expect(after.default_trial_days).toBe(21);

      // Tenant entitlements remain governed by their active subscription plan
      await withTenantContext(dhakaId, async (db) => {
        const ent = await fetchTenantEntitlements(db, dhakaId);
        expect(ent.isUsable).toBe(true);
        expect(ent.maxBranches).toBeGreaterThanOrEqual(1);
      });
    } finally {
      await withPlatformContext(async (db) => {
        await db.query(
          `UPDATE platform_settings SET platform_name = $1, default_trial_days = $2 WHERE id = 'global'`,
          [before.platform_name, before.default_trial_days]
        );
      });
    }
  });

  it('enforces feature flag dependencies and critical module protection', async () => {
    const flags = await getPlatformFeatureFlags();
    const superAdminFlag = flags.find((f) => f.code === 'super_admin');
    const waiterFlag = flags.find((f) => f.code === 'waiter_management');
    expect(superAdminFlag?.is_critical).toBe(true);
    expect(waiterFlag?.dependencies).toContain('customer_qr_ordering');

    // Toggle non-critical leaf module safely and restore
    try {
      await withPlatformContext(async (db) => {
        await db.query(`UPDATE platform_feature_flags SET is_enabled = FALSE WHERE code = 'analytics'`);
      });
      expect(await isPlatformModuleEnabled('analytics')).toBe(false);
    } finally {
      await withPlatformContext(async (db) => {
        await db.query(`UPDATE platform_feature_flags SET is_enabled = TRUE WHERE code = 'analytics'`);
      });
    }
    expect(await isPlatformModuleEnabled('analytics')).toBe(true);
  });

  it('masks integration secrets and never fabricates unconfigured checks or test emails', async () => {
    expect(maskSecret('')).toBeNull();
    expect(maskSecret('secret123456')).toBe('sec****456');

    const integrations = await getIntegrationStatuses();
    expect(integrations.length).toBeGreaterThanOrEqual(5);
    const ssl = integrations.find((i) => i.code === 'sslcommerz');
    expect(ssl?.credential_source).toBe('environment_managed');

    // SMS gateway has no credentials -> must truthfully report unverified, never verified
    const smsCheck = await runIntegrationCheck('sms_gateway', superAdminId, '127.0.0.1');
    expect(smsCheck.status).toBe('unverified');

    // Email provider status in test environment without Resend/SMTP keys
    const emailStatus = getEmailProviderStatus();
    if (!emailStatus.configured) {
      const res = await sendTransactionalEmail({
        to: 'test@example.com',
        subject: 'Phase 7 Test',
        html: '<p>Test</p>',
        text: 'Test',
        templateCode: 'phase7_test',
      });
      expect(res.ok).toBe(false);
    }
  });

  it('supports maintenance mode read/write with audit redaction and leaves maintenance OFF', async () => {
    try {
      await withPlatformContext(async (db) => {
        await db.query(
          `UPDATE platform_settings SET maintenance_mode = TRUE, maintenance_message = 'Test Window' WHERE id = 'global'`
        );
        await writeAuditLog(db, {
          actorUserId: superAdminId,
          actorRole: 'super_admin',
          action: 'platform_maintenance_enabled',
          entityType: 'platform_maintenance',
          entityId: 'global',
          reason: 'Automated test',
          beforeData: { maintenance_mode: false, secret: 'raw-secret-should-redact' },
          afterData: { maintenance_mode: true },
        });
      });

      const maint = await getPublicMaintenanceState();
      expect(maint.maintenance_mode).toBe(true);
      expect(maint.maintenance_message).toBe('Test Window');

      await withPlatformContext(async (db) => {
        const { rows } = await db.query<{ before_data: Record<string, unknown> }>(
          `SELECT before_data FROM audit_logs WHERE entity_type = 'platform_maintenance' ORDER BY created_at DESC LIMIT 1`
        );
        expect(rows[0]?.before_data?.secret).toBe('[REDACTED]');
      });
    } finally {
      await withPlatformContext(async (db) => {
        await db.query(
          `UPDATE platform_settings SET maintenance_mode = FALSE, maintenance_message = $1 WHERE id = 'global'`,
          ['QR Dine is undergoing scheduled maintenance. Please try again shortly.']
        );
      });
    }

    const finalMaint = await getPublicMaintenanceState();
    expect(finalMaint.maintenance_mode).toBe(false);
  });
});
