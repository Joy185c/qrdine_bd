import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { rawQuery, runInTransaction } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { requireAuth } from '@/lib/auth/session';
import { generateOpaqueToken, hmacSha256 } from '@/lib/utils';
import { env } from '@/lib/env';
import { sendVerificationEmail } from '@/lib/email/mailer';

const VerifySchema = z.object({
  token: z.string().min(16).max(256),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    checkRateLimit(`verify_email:ip:${ip}`, 15, 3_600_000, 'Too many verification attempts.');
    const body = VerifySchema.parse(await req.json());
    const tokenHash = hmacSha256(env.authJwtSecret, body.token);

    const { rows } = await rawQuery<{
      id: string;
      user_id: string;
      expires_at: string;
      verified_at: string | null;
    }>(
      `SELECT id, user_id, expires_at, verified_at
       FROM email_verification_tokens
       WHERE token_hash = $1 LIMIT 1`,
      [tokenHash]
    );

    if (rows.length === 0) {
      throw new DomainError('Invalid or expired verification link.', 400, 'INVALID_VERIFICATION_TOKEN');
    }

    const row = rows[0];
    if (row.verified_at) {
      return NextResponse.json({ ok: true, alreadyVerified: true, message: 'Email already verified.' });
    }
    if (new Date(row.expires_at) < new Date()) {
      throw new DomainError('Verification link has expired. Please request a new one.', 400, 'VERIFICATION_EXPIRED');
    }

    await runInTransaction(async (db) => {
      await db.query(`UPDATE users SET email_verified_at = NOW(), updated_at = NOW() WHERE id = $1`, [row.user_id]);
      await db.query(`UPDATE email_verification_tokens SET verified_at = NOW() WHERE id = $1`, [row.id]);
    });

    return NextResponse.json({ ok: true, message: 'Email verified successfully.' });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const ip = getClientIp(req);
    checkRateLimit(`resend_verify:${ctx.userId}:${ip}`, 3, 3_600_000, 'Verification email rate limit reached. Try again later.');

    const { rows } = await rawQuery<{ email: string; email_verified_at: string | null; full_name: string | null }>(
      `SELECT u.email, u.email_verified_at, up.full_name
       FROM users u LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE u.id = $1 LIMIT 1`,
      [ctx.userId]
    );
    const user = rows[0];
    if (!user?.email) throw new DomainError('User email not found', 404, 'USER_NOT_FOUND');
    if (user.email_verified_at) {
      return NextResponse.json({ ok: true, alreadyVerified: true, message: 'Email is already verified.' });
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = hmacSha256(env.authJwtSecret, rawToken);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await rawQuery(
      `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
      [ctx.userId, tokenHash, expiresAt]
    );

    const verifyUrl = `${env.appUrl || 'http://localhost:3000'}/verify-email?token=${rawToken}`;
    const mailResult = await sendVerificationEmail({
      to: user.email,
      fullName: user.full_name ?? user.email,
      verifyUrl,
    });

    return NextResponse.json({
      ok: true,
      emailSent: mailResult.ok,
      message: mailResult.ok ? 'Verification email sent.' : 'Verification recorded (check server email configuration).',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
