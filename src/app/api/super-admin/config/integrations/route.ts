import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { writeAuditLog } from '@/lib/audit';
import { env } from '@/lib/env';
import { getIntegrationStatuses, runIntegrationCheck } from '@/lib/platform-config';

const UpdateIntegrationSchema = z.object({
  code: z.enum(['sslcommerz', 'email_delivery', 'sms_gateway', 'supabase_db', 'storage_service']),
  is_enabled: z.boolean().optional(),
  mode: z.enum(['sandbox', 'production', 'managed', 'local']).optional(),
  reason: z.string().trim().max(300).optional(),
});

const CheckIntegrationSchema = z.object({
  code: z.enum(['sslcommerz', 'email_delivery', 'sms_gateway', 'supabase_db', 'storage_service']),
});

export async function GET() {
  try {
    await requireSuperAdmin();
    const integrations = await getIntegrationStatuses();
    return NextResponse.json({ integrations });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const ip = getClientIp(req);
    checkRateLimit(`sa-integ-update:${ctx.userId}`, 25, 60_000, 'Too many integration updates');

    const body = UpdateIntegrationSchema.parse(await req.json());

    if (body.code === 'supabase_db' && body.is_enabled === false) {
      throw new DomainError('Database integration cannot be disabled.', 400, 'CRITICAL_INTEGRATION');
    }

    if (body.code === 'sslcommerz' && body.mode === 'production') {
      if (!env.sslcommerz.storeId || !env.sslcommerz.storePassword || env.sslcommerz.sandbox) {
        throw new DomainError(
          'SSLCommerz production mode requires SSLCOMMERZ_STORE_ID, SSLCOMMERZ_STORE_PASSWORD, and SSLCOMMERZ_SANDBOX=false in environment.',
          400,
          'MISSING_LIVE_CREDENTIALS'
        );
      }
    }

    const updated = await withPlatformContext(async (db) => {
      const { rows } = await db.query<{ is_enabled: boolean; mode: string }>(
        `SELECT is_enabled, mode FROM platform_integrations WHERE code = $1 LIMIT 1`,
        [body.code]
      );
      if (!rows[0]) throw new DomainError('Integration not found', 404, 'INTEGRATION_NOT_FOUND');

      const nextEnabled = body.is_enabled ?? rows[0].is_enabled;
      const nextMode = body.mode ?? rows[0].mode;

      await db.query(
        `UPDATE platform_integrations
         SET is_enabled = $2, mode = $3, updated_by_user_id = $4, updated_at = NOW()
         WHERE code = $1`,
        [body.code, nextEnabled, nextMode, ctx.userId]
      );

      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'platform_integration_updated',
        entityType: 'platform_integration',
        entityId: body.code,
        reason: body.reason ?? `Updated ${body.code} integration`,
        beforeData: rows[0],
        afterData: { is_enabled: nextEnabled, mode: nextMode },
        ipAddress: ip,
      });

      return getIntegrationStatuses(db);
    });

    return NextResponse.json({ ok: true, integrations: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const ip = getClientIp(req);
    checkRateLimit(`sa-integ-check:${ctx.userId}`, 15, 60_000, 'Too many integration checks');

    const body = CheckIntegrationSchema.parse(await req.json());
    const result = await runIntegrationCheck(body.code, ctx.userId, ip);
    const integrations = await getIntegrationStatuses();
    return NextResponse.json({ ok: result.status === 'verified', check: result, integrations });
  } catch (err) {
    return handleApiError(err);
  }
}
