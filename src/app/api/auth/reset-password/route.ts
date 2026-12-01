import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { rawQuery, runInTransaction } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp, validatePasswordStrength } from '@/lib/security';
import { hashPassword } from '@/lib/auth/session';
import { hmacSha256 } from '@/lib/utils';
import { env } from '@/lib/env';

const ResetPasswordSchema = z.object({
  token: z.string().min(16).max(256),
  newPassword: z.string().min(8).max(128),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    checkRateLimit(`reset_pw:ip:${ip}`, 10, 3_600_000, 'Too many password reset attempts. Try again later.');

    const body = ResetPasswordSchema.parse(await req.json());

    // Enforce strong password
    validatePasswordStrength(body.newPassword);

    const tokenHash = hmacSha256(env.authJwtSecret, body.token);

    // Look up the token
    const { rows: tokenRows } = await rawQuery<{
      id: string;
      user_id: string;
      expires_at: string;
      used_at: string | null;
    }>(
      `SELECT id, user_id, expires_at, used_at FROM password_reset_tokens
       WHERE token_hash = $1 LIMIT 1`,
      [tokenHash]
    );

    if (tokenRows.length === 0) {
      throw new DomainError('Invalid or expired password reset link.', 400, 'INVALID_RESET_TOKEN');
    }

    const tokenRow = tokenRows[0];

    if (tokenRow.used_at) {
      throw new DomainError('This reset link has already been used.', 400, 'RESET_TOKEN_USED');
    }

    if (new Date(tokenRow.expires_at) < new Date()) {
      throw new DomainError('This reset link has expired. Please request a new one.', 400, 'RESET_TOKEN_EXPIRED');
    }

    const passwordHash = await hashPassword(body.newPassword);

    await runInTransaction(async (db) => {
      // Update password
      await db.query(
        `UPDATE users SET password_hash = $1, failed_login_attempts = 0, locked_until = NULL,
                          updated_at = NOW()
         WHERE id = $2`,
        [passwordHash, tokenRow.user_id]
      );

      // Mark token as used
      await db.query(
        `UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`,
        [tokenRow.id]
      );

      // Revoke all active sessions for security
      await db.query(
        `UPDATE user_sessions SET revoked_at = NOW()
         WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
        [tokenRow.user_id]
      );
    });

    return NextResponse.json({
      ok: true,
      message: 'Password updated successfully. Please sign in with your new password.',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
