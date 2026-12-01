import { rawQuery, getDbEngineName } from '../src/lib/db';

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

async function runChecks() {
  const results: CheckResult[] = [];
  const isProd = process.env.NODE_ENV === 'production';

  const secrets = ['AUTH_JWT_SECRET', 'QR_SIGNING_SECRET', 'ORDER_TOKEN_SECRET'] as const;
  for (const key of secrets) {
    const val = process.env[key] ?? '';
    const looksPlaceholder = val.includes('replace-with') || val.includes('change-me');
    const valid = val.length >= 32 && !looksPlaceholder;
    results.push({
      name: `Secret: ${key}`,
      ok: isProd ? valid : val.length >= 16 || !val,
      detail: valid ? '32+ chars configured' : isProd ? 'Missing, short (<32), or placeholder' : 'Using dev fallback',
    });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? '';
  results.push({
    name: 'NEXT_PUBLIC_APP_URL',
    ok: isProd ? appUrl.startsWith('https://') : Boolean(appUrl),
    detail: appUrl || 'Not set (default http://localhost:3000)',
  });

  const dbEngine = getDbEngineName();
  results.push({
    name: 'Database Engine',
    ok: isProd ? dbEngine === 'postgres' : true,
    detail: dbEngine === 'postgres' ? 'PostgreSQL via DATABASE_URL' : 'Embedded PGlite (dev only)',
  });

  const emailConfigured = Boolean(process.env.RESEND_API_KEY || process.env.SMTP_HOST);
  results.push({
    name: 'Email Provider (Resend/SMTP)',
    ok: isProd ? emailConfigured : true,
    detail: process.env.RESEND_API_KEY
      ? 'Resend API configured'
      : process.env.SMTP_HOST
        ? `SMTP (${process.env.SMTP_HOST})`
        : 'Not configured',
  });

  const sslSandbox = (process.env.SSLCOMMERZ_SANDBOX ?? 'true') !== 'false';
  const sslCreds = Boolean(process.env.SSLCOMMERZ_STORE_ID && process.env.SSLCOMMERZ_STORE_PASSWORD);
  results.push({
    name: 'SSLCommerz Payment Gateway',
    ok: sslSandbox ? true : sslCreds,
    detail: sslSandbox
      ? sslCreds
        ? 'Sandbox with merchant creds'
        : 'Sandbox simulator mode'
      : sslCreds
        ? 'Live merchant credentials configured'
        : 'Missing live SSLCOMMERZ_STORE_ID / STORE_PASSWORD',
  });

  try {
    const { rows: mig } = await rawQuery<{ filename: string }>(
      `SELECT filename FROM schema_migrations ORDER BY filename DESC LIMIT 1`
    );
    const { rows: role } = await rawQuery<{ rolname: string }>(
      `SELECT rolname FROM pg_roles WHERE rolname = 'qrdine_app' LIMIT 1`
    );
    results.push({
      name: 'DB Schema & qrdine_app Role',
      ok: Boolean(mig[0]?.filename && role[0]?.rolname),
      detail: `Latest migration: ${mig[0]?.filename ?? 'none'}, RLS role: ${role[0]?.rolname ?? 'missing'}`,
    });
  } catch (err) {
    results.push({
      name: 'DB Connectivity',
      ok: false,
      detail: err instanceof Error ? err.message : 'Failed to connect',
    });
  }

  console.log('\nQR Dine Production Readiness Check:');
  console.log('====================================');
  let failures = 0;
  for (const r of results) {
    const mark = r.ok ? 'PASS' : 'FAIL';
    if (!r.ok) failures += 1;
    console.log(`[${mark}] ${r.name}: ${r.detail}`);
  }
  console.log('');
  process.exit(failures > 0 && isProd ? 1 : 0);
}

runChecks().catch((err) => {
  console.error('[verify-prod-ready] Error:', err);
  process.exit(1);
});
