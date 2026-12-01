import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { rawQuery } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { generateOpaqueToken, hmacSha256 } from '@/lib/utils';
import { env } from '@/lib/env';
import { sendPasswordResetEmail } from '@/lib/email/mailer';

const ForgotPasswordSchema = z.object({
  email: z.string().email(),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    checkRateLimit(`forgot_pw:ip:${ip}`, 3, 3_600_000, 'Too many password reset requests. Try again in 1 hour.');

    const body = ForgotPasswordSchema.parse(await req.json());
    const email = body.email.trim().toLowerCase();

    // Always return 200 — never leak whether email exists
    const { rows } = await rawQuery<{ id: string }>(
      `SELECT id FROM users WHERE LOWER(email) = $1 AND is_active = TRUE LIMIT 1`,
      [email]
    );

    if (rows.length > 0) {
      const userId = rows[0].id;

      await rawQuery(
        `UPDATE password_reset_tokens SET used_at = NOW()
         WHERE user_id = $1 AND used_at IS NULL AND expires_at > NOW()`,
        [userId]
      );

      const rawToken = generateOpaqueToken(32);
      const tokenHash = hmacSha256(env.authJwtSecret, rawToken);
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

      await rawQuery(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, requested_ip)
         VALUES ($1, $2, $3, $4)`,
        [userId, tokenHash, expiresAt, ip]
      );

      const resetUrl = `${env.appUrl || 'http://localhost:3000'}/reset-password?token=${rawToken}`;
      const result = await sendPasswordResetEmail({ to: email, resetUrl });
      if (!result.ok && env.nodeEnv !== 'production') {
        console.log(`[DEV] Password reset link for ${email}: ${resetUrl}`);
      }
    }

    return NextResponse.json({
      ok: true,
      message: 'If an account exists with that email, a reset link has been sent.',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
