import crypto from 'crypto';

function getOrWarnDevSecret(name: string, fallbackSeed: string): string {
  const val = process.env[name];
  const isProd = process.env.NODE_ENV === 'production';
  const looksPlaceholder = Boolean(val && (val.includes('replace-with') || val.includes('change-me')));
  if (val && val.length >= (isProd ? 32 : 16) && !looksPlaceholder) return val;
  if (isProd) {
    throw new Error(`Missing or weak required production environment variable (32+ chars, non-placeholder): ${name}`);
  }
  return crypto.createHash('sha256').update(`qrdine-dev-${fallbackSeed}`).digest('hex');
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  appUrl: process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000',
  databaseUrl: process.env.DATABASE_URL ?? '',
  pgliteDataDir: process.env.PGLITE_DATA_DIR ?? '.data/qrdine-pg',
  allowEmbeddedDbInProd: process.env.ALLOW_PGLITE_IN_PROD === 'true',
  get authJwtSecret() {
    return getOrWarnDevSecret('AUTH_JWT_SECRET', 'auth-jwt');
  },
  get qrSigningSecret() {
    return getOrWarnDevSecret('QR_SIGNING_SECRET', 'qr-signing');
  },
  get orderTokenSecret() {
    return getOrWarnDevSecret('ORDER_TOKEN_SECRET', 'order-token');
  },
  sslcommerz: {
    storeId: process.env.SSLCOMMERZ_STORE_ID ?? '',
    storePassword: process.env.SSLCOMMERZ_STORE_PASSWORD ?? '',
    sandbox: (process.env.SSLCOMMERZ_SANDBOX ?? 'true') !== 'false',
  },
  supabase: {
    url: (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, ''),
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    imageBucket: process.env.SUPABASE_IMAGE_BUCKET ?? 'menu-images',
  },
  email: {
    from: process.env.EMAIL_FROM ?? 'QR Dine <no-reply@qrdine.app>',
    resendApiKey: process.env.RESEND_API_KEY ?? '',
    smtpHost: process.env.SMTP_HOST ?? '',
    smtpPort: Number(process.env.SMTP_PORT ?? 587),
    smtpSecure: process.env.SMTP_SECURE === 'true',
    smtpUser: process.env.SMTP_USER ?? '',
    smtpPass: process.env.SMTP_PASS ?? '',
  },
};
