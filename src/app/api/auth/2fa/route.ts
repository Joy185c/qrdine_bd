import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { generateTotpSetup, hashPassword, requireAuth, verifyTotpCode } from '@/lib/auth/session';
import { rawQuery } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { logAuditStandalone } from '@/lib/audit';
import { checkRateLimit } from '@/lib/security';

export async function GET() {
  try {
    const ctx = await requireAuth();
    const setup = generateTotpSetup(ctx.email ?? ctx.userId);
    return NextResponse.json({
      totpEnabled: ctx.totpEnabled,
      setup,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const Enable2FASchema = z.object({
  action: z.enum(['enable', 'disable']),
  secretBase32: z.string().optional(),
  code: z.string().min(6).max(12),
  recoveryCodes: z.array(z.string()).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    checkRateLimit(`2fa:${ctx.userId}`, 10, 300_000, 'Too many 2FA attempts. Please wait 5 minutes.');
    const body = Enable2FASchema.parse(await req.json());

    if (body.action === 'enable') {
      if (!body.secretBase32) throw new DomainError('Missing TOTP secret', 400, 'MISSING_SECRET');
      if (!verifyTotpCode(body.secretBase32, body.code)) {
        throw new DomainError('Invalid 6-digit authenticator code', 400, 'INVALID_CODE');
      }
      const hashedRecovery = await Promise.all((body.recoveryCodes ?? []).map((c) => hashPassword(c)));
      await rawQuery(
        `UPDATE users SET totp_secret = $1, totp_enabled = TRUE, recovery_codes_hash = $2::jsonb WHERE id = $3`,
        [body.secretBase32, JSON.stringify(hashedRecovery), ctx.userId]
      );
      await rawQuery(
        `UPDATE user_sessions SET two_fa_verified = TRUE, step_up_verified_at = NOW() WHERE id = $1`,
        [ctx.sessionId]
      );
      await logAuditStandalone({
        actorUserId: ctx.userId,
        actorRole: ctx.isSuperAdmin ? 'super_admin' : 'user',
        action: 'auth.2fa_enabled',
        entityType: 'user',
        entityId: ctx.userId,
      });
      return NextResponse.json({ ok: true, totpEnabled: true });
    }

    // disable
    const { rows } = await rawQuery<{ totp_secret: string | null }>(
      `SELECT totp_secret FROM users WHERE id = $1`,
      [ctx.userId]
    );
    if (!rows[0]?.totp_secret || !verifyTotpCode(rows[0].totp_secret, body.code)) {
      throw new DomainError('Invalid 2FA code', 400, 'INVALID_CODE');
    }
    await rawQuery(
      `UPDATE users SET totp_secret = NULL, totp_enabled = FALSE, recovery_codes_hash = '[]'::jsonb WHERE id = $1`,
      [ctx.userId]
    );
    await logAuditStandalone({
      actorUserId: ctx.userId,
      actorRole: ctx.isSuperAdmin ? 'super_admin' : 'user',
      action: 'auth.2fa_disabled',
      entityType: 'user',
      entityId: ctx.userId,
    });
    return NextResponse.json({ ok: true, totpEnabled: false });
  } catch (err) {
    return handleApiError(err);
  }
}
