import { env } from '@/lib/env';
import type { DbExecutor } from '@/lib/db';
import { decryptProviderCredentials } from './crypto';
import { MockEmailAdapter } from './mock';
import { ResendEmailAdapter } from './resend';
import { SmtpEmailAdapter } from './smtp';
import type { EmailProviderAdapter } from './types';

export interface ResolvedProvider {
  adapter: EmailProviderAdapter;
  isSimulated: boolean;
  providerScope: 'central' | 'shop_owned';
  providerName: string;
}

export async function resolveCentralEmailProvider(db: DbExecutor): Promise<ResolvedProvider> {
  const { rows } = await db.query<{
    central_provider: 'resend' | 'smtp' | 'disabled';
    central_api_key_encrypted: string | null;
  }>(`SELECT central_provider, central_api_key_encrypted FROM platform_email_config WHERE id = 'global' LIMIT 1`);

  const cfg = rows[0];
  if (cfg?.central_provider === 'disabled') {
    throw new Error('Central QRDine email provider is disabled by Super Admin');
  }

  let resendKey = env.email.resendApiKey;
  if (!resendKey && cfg?.central_api_key_encrypted) {
    try {
      const dec = decryptProviderCredentials<{ apiKey?: string }>(cfg.central_api_key_encrypted);
      if (dec.apiKey) resendKey = dec.apiKey;
    } catch {
      // Ignore malformed key, fall back to env/mock
    }
  }

  if (resendKey && (cfg?.central_provider ?? 'resend') === 'resend') {
    return {
      adapter: new ResendEmailAdapter(resendKey),
      isSimulated: false,
      providerScope: 'central',
      providerName: 'resend',
    };
  }

  if (env.email.smtpHost && cfg?.central_provider === 'smtp') {
    return {
      adapter: new SmtpEmailAdapter({
        host: env.email.smtpHost,
        port: env.email.smtpPort,
        secure: env.email.smtpSecure,
        user: env.email.smtpUser,
        pass: env.email.smtpPass,
      }),
      isSimulated: false,
      providerScope: 'central',
      providerName: 'smtp',
    };
  }

  return {
    adapter: new MockEmailAdapter(),
    isSimulated: true,
    providerScope: 'central',
    providerName: 'mock',
  };
}

export async function resolveShopOwnedEmailProvider(
  db: DbExecutor,
  restaurantId: string,
  providerId: string
): Promise<ResolvedProvider> {
  const { rows } = await db.query<{
    id: string;
    provider_type: 'resend' | 'smtp';
    smtp_host: string | null;
    smtp_port: number | null;
    smtp_secure: boolean | null;
    smtp_username: string | null;
    credentials_encrypted: string;
    verification_status: string;
    is_active: boolean;
  }>(
    `SELECT id, provider_type, smtp_host, smtp_port, smtp_secure, smtp_username,
            credentials_encrypted, verification_status, is_active
     FROM tenant_email_providers
     WHERE id = $1 AND restaurant_id = $2
     LIMIT 1`,
    [providerId, restaurantId]
  );

  const row = rows[0];
  if (!row) {
    throw new Error('Tenant email provider not found or access denied');
  }
  if (!row.is_active || row.verification_status !== 'verified') {
    throw new Error('Shop-owned provider is not verified and active');
  }

  const creds = decryptProviderCredentials<{ apiKey?: string; password?: string }>(row.credentials_encrypted);

  if (row.provider_type === 'resend') {
    if (!creds.apiKey) throw new Error('Missing encrypted Resend API key');
    if (creds.apiKey.startsWith('re_test_mock_')) {
      return {
        adapter: new MockEmailAdapter(),
        isSimulated: true,
        providerScope: 'shop_owned',
        providerName: 'resend',
      };
    }
    return {
      adapter: new ResendEmailAdapter(creds.apiKey),
      isSimulated: false,
      providerScope: 'shop_owned',
      providerName: 'resend',
    };
  }

  if (!row.smtp_host) throw new Error('Missing SMTP host');
  if (row.smtp_host === 'mock.smtp.local') {
    return {
      adapter: new MockEmailAdapter(),
      isSimulated: true,
      providerScope: 'shop_owned',
      providerName: 'smtp',
    };
  }
  return {
    adapter: new SmtpEmailAdapter({
      host: row.smtp_host,
      port: row.smtp_port ?? 587,
      secure: Boolean(row.smtp_secure),
      user: row.smtp_username ?? '',
      pass: creds.password ?? '',
    }),
    isSimulated: false,
    providerScope: 'shop_owned',
    providerName: 'smtp',
  };
}
