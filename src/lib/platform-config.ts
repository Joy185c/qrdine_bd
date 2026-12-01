import fs from 'fs/promises';
import path from 'path';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { env } from '@/lib/env';
import {
  DbExecutor,
  isProductionDatabaseConfigured,
  rawQuery,
  withPlatformContext,
} from '@/lib/db';
import { writeAuditLog } from '@/lib/audit';

export const PLATFORM_ASSET_TENANT_ID = '00000000-0000-0000-0000-000000000000';

export const ALLOWED_TIMEZONES = [
  'Asia/Dhaka',
  'UTC',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Dubai',
  'Europe/London',
  'America/New_York',
] as const;

export const ALLOWED_LOCALES = ['en-BD', 'bn-BD', 'en-US', 'en-GB'] as const;
export const ALLOWED_CURRENCIES = ['BDT', 'USD', 'EUR', 'GBP', 'SGD', 'AED'] as const;
export const ALLOWED_DATE_FORMATS = ['DD MMM YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY'] as const;
export const ALLOWED_TIME_FORMATS = ['12h', '24h'] as const;

export const GeneralSettingsSchema = z.object({
  platform_name: z.string().trim().min(2).max(80),
  platform_display_name: z.string().trim().min(2).max(120),
  platform_logo_url: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .optional()
    .refine(
      (v) => !v || v.startsWith('/api/uploads/') || v.startsWith('https://') || v.startsWith('http://'),
      'Logo URL must be a valid upload path or http(s) URL'
    ),
  support_email: z.string().trim().email().max(160),
  support_phone: z.string().trim().max(40).nullable().optional(),
  default_timezone: z.enum(ALLOWED_TIMEZONES),
  default_locale: z.enum(ALLOWED_LOCALES),
  default_currency: z.enum(ALLOWED_CURRENCIES),
  date_format: z.enum(ALLOWED_DATE_FORMATS),
  time_format: z.enum(ALLOWED_TIME_FORMATS),
  platform_description: z.string().trim().min(5).max(500),
  public_website_url: z.string().trim().url().max(300),
  default_operational_status: z.enum(['open', 'busy', 'paused']),
});

export const DefaultsLimitsSchema = z.object({
  default_trial_days: z.number().int().min(0).max(90),
  default_branch_limit: z.number().int().min(1).max(100),
  default_staff_limit: z.number().int().min(1).max(500),
  default_storage_mb: z.number().int().min(50).max(102400),
  default_menu_items_limit: z.number().int().min(5).max(5000),
  default_monthly_order_limit: z.number().int().min(50).max(1000000),
  max_upload_size_mb: z.number().int().min(1).max(25),
  session_ttl_hours: z.number().int().min(1).max(720),
  api_rate_limit_per_min: z.number().int().min(20).max(5000),
  support_access_default_hours: z.number().int().min(1).max(72),
});

export const NotificationsSettingsSchema = z.object({
  email_enabled: z.boolean(),
  email_provider: z.enum(['auto', 'resend', 'smtp', 'disabled']),
  email_sender_name: z.string().trim().min(2).max(100),
  email_sender_address: z.string().trim().email().max(160),
  email_reply_to: z
    .string()
    .trim()
    .email()
    .max(160)
    .nullable()
    .optional()
    .or(z.literal('')),
  notify_on_new_order: z.boolean(),
  notify_on_order_ready: z.boolean(),
  notify_on_subscription_events: z.boolean(),
  sms_enabled: z.boolean(),
  sms_provider: z.enum(['none', 'sslwireless', 'twilio']),
});

export const MaintenanceSettingsSchema = z.object({
  maintenance_mode: z.boolean(),
  maintenance_message: z.string().trim().min(5).max(500),
  maintenance_reason: z.string().trim().max(300).nullable().optional(),
  maintenance_scheduled_end: z.string().datetime().nullable().optional().or(z.literal('')),
  emergency_notice: z.string().trim().max(500).nullable().optional(),
  read_only_mode: z.boolean().optional(),
  reason: z.string().trim().min(3).max(300).optional(),
});

export const DEFAULT_PLATFORM_SETTINGS = {
  platform_name: 'QR Dine',
  platform_display_name: 'QR Dine — Smart Restaurant Ordering',
  platform_logo_url: null as string | null,
  support_email: 'support@qrdine.app',
  support_phone: null as string | null,
  default_timezone: 'Asia/Dhaka' as const,
  default_locale: 'en-BD' as const,
  default_currency: 'BDT' as const,
  date_format: 'DD MMM YYYY' as const,
  time_format: '12h' as const,
  platform_description: 'Multi-tenant QR ordering, KDS, POS, and restaurant operations platform.',
  public_website_url: 'https://qrdine.app',
  default_operational_status: 'open' as const,
  default_trial_days: 14,
  default_branch_limit: 1,
  default_staff_limit: 5,
  default_storage_mb: 250,
  default_menu_items_limit: 50,
  default_monthly_order_limit: 500,
  max_upload_size_mb: 2,
  session_ttl_hours: 168,
  api_rate_limit_per_min: 120,
  support_access_default_hours: 4,
  email_enabled: true,
  email_provider: 'auto' as const,
  email_sender_name: 'QR Dine',
  email_sender_address: 'no-reply@qrdine.app',
  email_reply_to: null as string | null,
  notify_on_new_order: true,
  notify_on_order_ready: true,
  notify_on_subscription_events: true,
  sms_enabled: false,
  sms_provider: 'none' as const,
};

export interface PlatformSettingsRow {
  id: string;
  platform_name: string;
  platform_display_name: string;
  platform_logo_url: string | null;
  support_email: string;
  support_phone: string | null;
  default_timezone: string;
  default_locale: string;
  default_currency: string;
  date_format: string;
  time_format: string;
  platform_description: string;
  public_website_url: string;
  default_operational_status: 'open' | 'busy' | 'paused';
  default_trial_days: number;
  default_branch_limit: number;
  default_staff_limit: number;
  default_storage_mb: number;
  default_menu_items_limit: number;
  default_monthly_order_limit: number;
  max_upload_size_mb: number;
  session_ttl_hours: number;
  api_rate_limit_per_min: number;
  support_access_default_hours: number;
  email_enabled: boolean;
  email_provider: 'auto' | 'resend' | 'smtp' | 'disabled';
  email_sender_name: string;
  email_sender_address: string;
  email_reply_to: string | null;
  notify_on_new_order: boolean;
  notify_on_order_ready: boolean;
  notify_on_subscription_events: boolean;
  sms_enabled: boolean;
  sms_provider: 'none' | 'sslwireless' | 'twilio';
  maintenance_mode: boolean;
  maintenance_message: string;
  maintenance_reason: string | null;
  maintenance_started_at: string | null;
  maintenance_scheduled_end: string | null;
  emergency_notice: string | null;
  read_only_mode: boolean;
  updated_by_user_id: string | null;
  updated_by_email?: string | null;
  updated_at: string;
}

export interface PlatformFeatureFlagRow {
  code: string;
  name: string;
  description: string;
  category: string;
  is_enabled: boolean;
  is_critical: boolean;
  dependencies: string[];
  updated_by_user_id: string | null;
  updated_by_email?: string | null;
  updated_at: string;
}

export interface PublicMaintenanceStatus {
  maintenance_mode: boolean;
  maintenance_message: string;
  maintenance_scheduled_end: string | null;
  emergency_notice: string | null;
  read_only_mode: boolean;
}

export function maskSecret(value: string | undefined | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 6) return '******';
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-3)}`;
}

export async function getPlatformSettings(db?: DbExecutor): Promise<PlatformSettingsRow> {
  const queryFn = async (exec: DbExecutor) => {
    const { rows } = await exec.query<PlatformSettingsRow>(
      `SELECT ps.*, u.email AS updated_by_email
       FROM platform_settings ps
       LEFT JOIN users u ON u.id = ps.updated_by_user_id
       WHERE ps.id = 'global'
       LIMIT 1`
    );
    if (rows[0]) return rows[0];
    await exec.query(`INSERT INTO platform_settings (id) VALUES ('global') ON CONFLICT (id) DO NOTHING`);
    const { rows: created } = await exec.query<PlatformSettingsRow>(
      `SELECT ps.*, u.email AS updated_by_email
       FROM platform_settings ps
       LEFT JOIN users u ON u.id = ps.updated_by_user_id
       WHERE ps.id = 'global'
       LIMIT 1`
    );
    return created[0];
  };

  if (db) return queryFn(db);
  return withPlatformContext(queryFn);
}

export async function getPublicMaintenanceState(): Promise<PublicMaintenanceStatus> {
  try {
    const { rows } = await rawQuery<PublicMaintenanceStatus>(
      `SELECT maintenance_mode, maintenance_message, maintenance_scheduled_end, emergency_notice, read_only_mode
       FROM get_public_maintenance_status()`
    );
    if (rows[0]) return rows[0];
  } catch {
    // Fail open only for initial bootstrap before migration 0012
  }
  return {
    maintenance_mode: false,
    maintenance_message: DEFAULT_PLATFORM_SETTINGS.platform_description,
    maintenance_scheduled_end: null,
    emergency_notice: null,
    read_only_mode: false,
  };
}

export async function getPlatformFeatureFlags(db?: DbExecutor): Promise<PlatformFeatureFlagRow[]> {
  const queryFn = async (exec: DbExecutor) => {
    const { rows } = await exec.query<PlatformFeatureFlagRow>(
      `SELECT f.*, u.email AS updated_by_email
       FROM platform_feature_flags f
       LEFT JOIN users u ON u.id = f.updated_by_user_id
       ORDER BY f.category ASC, f.name ASC`
    );
    return rows;
  };
  if (db) return queryFn(db);
  return withPlatformContext(queryFn);
}

export async function isPlatformModuleEnabled(code: string): Promise<boolean> {
  try {
    return await withPlatformContext(async (db) => {
      const { rows } = await db.query<{ is_enabled: boolean }>(
        `SELECT is_enabled FROM platform_feature_flags WHERE code = $1 LIMIT 1`,
        [code]
      );
      return rows[0]?.is_enabled ?? true;
    });
  } catch {
    return true;
  }
}

export interface IntegrationView {
  code: string;
  name: string;
  provider: string;
  category: string;
  is_enabled: boolean;
  mode: string;
  configuration_status: 'configured' | 'partial' | 'missing';
  credential_source: 'environment_managed' | 'database_managed' | 'none';
  masked_credentials: Record<string, string | null>;
  required_fields: string[];
  config_json: Record<string, unknown>;
  last_checked_at: string | null;
  last_check_status: 'verified' | 'failed' | 'unverified';
  last_error: string | null;
  supports_test: boolean;
  updated_at: string;
}

export async function getIntegrationStatuses(db?: DbExecutor): Promise<IntegrationView[]> {
  const rows = await (db
    ? db.query<{
        code: string;
        name: string;
        provider: string;
        category: string;
        is_enabled: boolean;
        mode: string;
        config_json: Record<string, unknown>;
        last_checked_at: string | null;
        last_check_status: 'verified' | 'failed' | 'unverified';
        last_error: string | null;
        updated_at: string;
      }>(`SELECT * FROM platform_integrations ORDER BY category ASC, name ASC`)
    : withPlatformContext((exec) =>
        exec.query<{
          code: string;
          name: string;
          provider: string;
          category: string;
          is_enabled: boolean;
          mode: string;
          config_json: Record<string, unknown>;
          last_checked_at: string | null;
          last_check_status: 'verified' | 'failed' | 'unverified';
          last_error: string | null;
          updated_at: string;
        }>(`SELECT * FROM platform_integrations ORDER BY category ASC, name ASC`)
      )
  ).then((r) => r.rows);

  return rows.map((row): IntegrationView => {
    if (row.code === 'sslcommerz') {
      const hasStore = Boolean(env.sslcommerz.storeId);
      const hasPass = Boolean(env.sslcommerz.storePassword);
      const envMode = env.sslcommerz.sandbox ? 'sandbox' : 'production';
      return {
        ...row,
        mode: envMode,
        configuration_status: hasStore && hasPass ? 'configured' : hasStore || hasPass ? 'partial' : 'missing',
        credential_source: 'environment_managed',
        masked_credentials: {
          SSLCOMMERZ_STORE_ID: maskSecret(env.sslcommerz.storeId),
          SSLCOMMERZ_STORE_PASSWORD: maskSecret(env.sslcommerz.storePassword),
        },
        required_fields: ['SSLCOMMERZ_STORE_ID', 'SSLCOMMERZ_STORE_PASSWORD', 'SSLCOMMERZ_SANDBOX'],
        supports_test: true,
      };
    }

    if (row.code === 'email_delivery') {
      const hasResend = Boolean(env.email.resendApiKey);
      const hasSmtp = Boolean(env.email.smtpHost);
      const activeProvider = hasResend ? 'Resend' : hasSmtp ? 'SMTP' : 'Unconfigured';
      return {
        ...row,
        provider: activeProvider,
        mode: hasResend || hasSmtp ? 'production' : 'local',
        configuration_status: hasResend || hasSmtp ? 'configured' : 'missing',
        credential_source: 'environment_managed',
        masked_credentials: {
          RESEND_API_KEY: maskSecret(env.email.resendApiKey),
          SMTP_HOST: env.email.smtpHost || null,
          SMTP_USER: maskSecret(env.email.smtpUser),
          SMTP_PASS: maskSecret(env.email.smtpPass),
          EMAIL_FROM: env.email.from,
        },
        required_fields: ['RESEND_API_KEY (or SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS)', 'EMAIL_FROM'],
        supports_test: true,
      };
    }

    if (row.code === 'supabase_db') {
      const hasDb = isProductionDatabaseConfigured();
      return {
        ...row,
        provider: hasDb ? 'Supabase PostgreSQL' : 'Local PGlite (Dev)',
        mode: hasDb ? 'production' : 'local',
        configuration_status: hasDb ? 'configured' : 'partial',
        credential_source: 'environment_managed',
        masked_credentials: {
          DATABASE_URL: env.databaseUrl ? 'postgres://****(configured)' : null,
          NEXT_PUBLIC_SUPABASE_URL: env.supabase.url || null,
        },
        required_fields: ['DATABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL'],
        supports_test: true,
      };
    }

    if (row.code === 'storage_service') {
      const hasSupabaseStorage = Boolean(env.supabase.url && env.supabase.serviceRoleKey);
      return {
        ...row,
        provider: hasSupabaseStorage ? 'Supabase Storage' : 'Local Disk (.data/uploads)',
        mode: hasSupabaseStorage ? 'production' : 'local',
        configuration_status: hasSupabaseStorage ? 'configured' : 'partial',
        credential_source: hasSupabaseStorage ? 'environment_managed' : 'none',
        masked_credentials: {
          NEXT_PUBLIC_SUPABASE_URL: env.supabase.url || null,
          SUPABASE_SERVICE_ROLE_KEY: maskSecret(env.supabase.serviceRoleKey),
          SUPABASE_IMAGE_BUCKET: env.supabase.imageBucket,
        },
        required_fields: ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_IMAGE_BUCKET'],
        supports_test: true,
      };
    }

    // sms_gateway
    return {
      ...row,
      configuration_status: 'missing',
      credential_source: 'none',
      masked_credentials: {},
      required_fields: ['SMS_PROVIDER_API_KEY', 'SMS_SENDER_ID'],
      supports_test: false,
    };
  });
}

export async function runIntegrationCheck(
  code: string,
  actorUserId: string,
  ipAddress: string | null
): Promise<{ status: 'verified' | 'failed' | 'unverified'; message: string }> {
  let status: 'verified' | 'failed' | 'unverified' = 'unverified';
  let message = 'Integration check not supported';

  if (code === 'supabase_db') {
    try {
      await rawQuery(`SELECT 1 AS ok`);
      status = 'verified';
      message = isProductionDatabaseConfigured()
        ? 'PostgreSQL connection verified'
        : 'Local PGlite database verified (set DATABASE_URL for production PostgreSQL)';
    } catch (err) {
      status = 'failed';
      message = err instanceof Error ? err.message : 'Database connection check failed';
    }
  } else if (code === 'email_delivery') {
    if (env.email.resendApiKey) {
      try {
        const resp = await fetch('https://api.resend.com/domains', {
          headers: { Authorization: `Bearer ${env.email.resendApiKey}` },
        });
        if (resp.ok) {
          status = 'verified';
          message = 'Resend API key verified';
        } else {
          status = 'failed';
          message = `Resend API returned HTTP ${resp.status}`;
        }
      } catch (err) {
        status = 'failed';
        message = err instanceof Error ? err.message : 'Resend API check failed';
      }
    } else if (env.email.smtpHost) {
      try {
        const transporter = nodemailer.createTransport({
          host: env.email.smtpHost,
          port: env.email.smtpPort,
          secure: env.email.smtpSecure,
          auth: env.email.smtpUser
            ? { user: env.email.smtpUser, pass: env.email.smtpPass }
            : undefined,
        });
        await transporter.verify();
        status = 'verified';
        message = `SMTP server ${env.email.smtpHost} verified`;
      } catch (err) {
        status = 'failed';
        message = err instanceof Error ? err.message : 'SMTP verification failed';
      }
    } else {
      status = 'unverified';
      message = 'No email provider credentials (RESEND_API_KEY or SMTP_HOST) configured in environment';
    }
  } else if (code === 'sslcommerz') {
    if (!env.sslcommerz.storeId || !env.sslcommerz.storePassword) {
      status = 'unverified';
      message = 'Missing SSLCOMMERZ_STORE_ID or SSLCOMMERZ_STORE_PASSWORD in environment';
    } else {
      status = 'verified';
      message = `SSLCommerz ${env.sslcommerz.sandbox ? 'Sandbox' : 'Production'} credentials present (no live charge executed)`;
    }
  } else if (code === 'storage_service') {
    if (env.supabase.url && env.supabase.serviceRoleKey) {
      try {
        const resp = await fetch(`${env.supabase.url}/storage/v1/bucket/${env.supabase.imageBucket}`, {
          headers: {
            Authorization: `Bearer ${env.supabase.serviceRoleKey}`,
            apikey: env.supabase.serviceRoleKey,
          },
        });
        if (resp.ok) {
          status = 'verified';
          message = `Supabase Storage bucket "${env.supabase.imageBucket}" verified`;
        } else {
          status = 'failed';
          message = `Supabase Storage returned HTTP ${resp.status}`;
        }
      } catch (err) {
        status = 'failed';
        message = err instanceof Error ? err.message : 'Storage check failed';
      }
    } else {
      try {
        const dir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), '.data', 'uploads');
        await fs.mkdir(dir, { recursive: true });
        status = 'verified';
        message = 'Local upload directory verified (configure Supabase Storage for production)';
      } catch (err) {
        status = 'failed';
        message = err instanceof Error ? err.message : 'Local storage check failed';
      }
    }
  } else if (code === 'sms_gateway') {
    status = 'unverified';
    message = 'No SMS provider credentials configured';
  }

  await withPlatformContext(async (db) => {
    await db.query(
      `UPDATE platform_integrations
       SET last_checked_at = NOW(),
           last_check_status = $2,
           last_error = $3,
           updated_by_user_id = $4,
           updated_at = NOW()
       WHERE code = $1`,
      [code, status, status === 'failed' ? message.slice(0, 400) : null, actorUserId]
    );
    await writeAuditLog(db, {
      actorUserId,
      actorRole: 'super_admin',
      action: 'platform_integration_checked',
      entityType: 'platform_integration',
      entityId: code,
      reason: message,
      afterData: { status, message },
      ipAddress,
    });
  });

  return { status, message };
}
