import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { writeAuditLog } from '@/lib/audit';
import { getEmailProviderStatus } from '@/lib/email/mailer';
import {
  DEFAULT_PLATFORM_SETTINGS,
  DefaultsLimitsSchema,
  GeneralSettingsSchema,
  NotificationsSettingsSchema,
  getIntegrationStatuses,
  getPlatformFeatureFlags,
  getPlatformSettings,
} from '@/lib/platform-config';

const PatchSettingsBodySchema = z.discriminatedUnion('section', [
  z.object({
    section: z.literal('general'),
    data: GeneralSettingsSchema.partial().refine(
      (obj) => Object.keys(obj).length > 0,
      'At least one general setting field must be provided'
    ),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    section: z.literal('defaults'),
    data: DefaultsLimitsSchema.partial().refine(
      (obj) => Object.keys(obj).length > 0,
      'At least one default/limit field must be provided'
    ),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    section: z.literal('notifications'),
    data: NotificationsSettingsSchema.partial().refine(
      (obj) => Object.keys(obj).length > 0,
      'At least one notification field must be provided'
    ),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    section: z.literal('reset_general'),
    confirm: z.literal(true),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    section: z.literal('reset_defaults'),
    confirm: z.literal(true),
    reason: z.string().trim().max(300).optional(),
  }),
]);

export async function GET() {
  try {
    await requireSuperAdmin();
    const data = await withPlatformContext(async (db) => {
      const [settings, features, integrations] = await Promise.all([
        getPlatformSettings(db),
        getPlatformFeatureFlags(db),
        getIntegrationStatuses(db),
      ]);
      return {
        settings,
        features,
        integrations,
        emailProviderStatus: getEmailProviderStatus(),
      };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const ip = getClientIp(req);
    checkRateLimit(`sa-config:${ctx.userId}`, 40, 60_000, 'Too many configuration updates');

    const rawBody = await req.json();
    const parsed = PatchSettingsBodySchema.parse(rawBody);

    const updated = await withPlatformContext(async (db) => {
      const before = await getPlatformSettings(db);

      let updates: Record<string, unknown> = {};
      if (parsed.section === 'reset_general') {
        updates = {
          platform_name: DEFAULT_PLATFORM_SETTINGS.platform_name,
          platform_display_name: DEFAULT_PLATFORM_SETTINGS.platform_display_name,
          platform_logo_url: DEFAULT_PLATFORM_SETTINGS.platform_logo_url,
          support_email: DEFAULT_PLATFORM_SETTINGS.support_email,
          support_phone: DEFAULT_PLATFORM_SETTINGS.support_phone,
          default_timezone: DEFAULT_PLATFORM_SETTINGS.default_timezone,
          default_locale: DEFAULT_PLATFORM_SETTINGS.default_locale,
          default_currency: DEFAULT_PLATFORM_SETTINGS.default_currency,
          date_format: DEFAULT_PLATFORM_SETTINGS.date_format,
          time_format: DEFAULT_PLATFORM_SETTINGS.time_format,
          platform_description: DEFAULT_PLATFORM_SETTINGS.platform_description,
          public_website_url: DEFAULT_PLATFORM_SETTINGS.public_website_url,
          default_operational_status: DEFAULT_PLATFORM_SETTINGS.default_operational_status,
        };
      } else if (parsed.section === 'reset_defaults') {
        updates = {
          default_trial_days: DEFAULT_PLATFORM_SETTINGS.default_trial_days,
          default_branch_limit: DEFAULT_PLATFORM_SETTINGS.default_branch_limit,
          default_staff_limit: DEFAULT_PLATFORM_SETTINGS.default_staff_limit,
          default_storage_mb: DEFAULT_PLATFORM_SETTINGS.default_storage_mb,
          default_menu_items_limit: DEFAULT_PLATFORM_SETTINGS.default_menu_items_limit,
          default_monthly_order_limit: DEFAULT_PLATFORM_SETTINGS.default_monthly_order_limit,
          max_upload_size_mb: DEFAULT_PLATFORM_SETTINGS.max_upload_size_mb,
          session_ttl_hours: DEFAULT_PLATFORM_SETTINGS.session_ttl_hours,
          api_rate_limit_per_min: DEFAULT_PLATFORM_SETTINGS.api_rate_limit_per_min,
          support_access_default_hours: DEFAULT_PLATFORM_SETTINGS.support_access_default_hours,
        };
      } else {
        updates = { ...parsed.data };
        if ('email_reply_to' in updates && updates.email_reply_to === '') {
          updates.email_reply_to = null;
        }
        if ('support_phone' in updates && updates.support_phone === '') {
          updates.support_phone = null;
        }
      }

      const entries = Object.entries(updates);
      if (entries.length === 0) {
        throw new DomainError('No fields to update', 400, 'EMPTY_UPDATE');
      }

      const setClauses = entries.map(([col], idx) => `${col} = $${idx + 1}`);
      setClauses.push(`updated_by_user_id = $${entries.length + 1}`);
      setClauses.push(`updated_at = NOW()`);
      const values = [...entries.map(([, val]) => val), ctx.userId];

      await db.query(
        `UPDATE platform_settings SET ${setClauses.join(', ')} WHERE id = 'global'`,
        values
      );

      const after = await getPlatformSettings(db);

      const beforeSlice: Record<string, unknown> = {};
      const afterSlice: Record<string, unknown> = {};
      for (const [key] of entries) {
        beforeSlice[key] = (before as unknown as Record<string, unknown>)[key] ?? null;
        afterSlice[key] = (after as unknown as Record<string, unknown>)[key] ?? null;
      }

      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: `platform_settings_${parsed.section}`,
        entityType: 'platform_settings',
        entityId: 'global',
        reason: parsed.reason ?? `Updated ${parsed.section}`,
        beforeData: beforeSlice,
        afterData: afterSlice,
        ipAddress: ip,
      });

      return after;
    });

    return NextResponse.json({ ok: true, settings: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
