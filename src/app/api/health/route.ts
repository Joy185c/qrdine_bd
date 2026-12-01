import { NextResponse } from 'next/server';
import {
  ensureBootstrapped,
  getDbEngineName,
  isProductionDatabaseConfigured,
  rawQuery,
} from '@/lib/db';
import { env } from '@/lib/env';
import { getEmailProviderStatus } from '@/lib/email/mailer';
import { realtimeBus } from '@/lib/realtime/bus';

export async function GET() {
  const started = Date.now();
  try {
    await ensureBootstrapped();
    const { rows: timeRows } = await rawQuery<{ now: string }>(`SELECT NOW()::text AS now`);
    const { rows: migRows } = await rawQuery<{ filename: string; applied_at: string }>(
      `SELECT filename, applied_at::text FROM schema_migrations ORDER BY filename DESC LIMIT 1`
    );

    const emailStatus = getEmailProviderStatus();
    const sslCredsConfigured = Boolean(env.sslcommerz.storeId && env.sslcommerz.storePassword);

    return NextResponse.json({
      ok: true,
      service: 'qr-dine',
      nodeEnv: env.nodeEnv,
      dbEngine: getDbEngineName(),
      productionDbReady: isProductionDatabaseConfigured(),
      dbTime: timeRows[0]?.now ?? null,
      migrationVersion: migRows[0]?.filename ?? 'unknown',
      emailProvider: emailStatus.provider,
      emailConfigured: emailStatus.configured,
      paymentGatewayMode: env.sslcommerz.sandbox ? 'sandbox' : 'live',
      paymentCredentialsConfigured: sslCredsConfigured,
      realtime: realtimeBus.getStats(),
      latencyMs: Date.now() - started,
      uptimeSeconds: Math.round(process.uptime()),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        service: 'qr-dine',
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'Health check failed',
      },
      { status: 500 }
    );
  }
}
