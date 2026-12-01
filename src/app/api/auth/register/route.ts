import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { rawQuery, withTenantContext, withPlatformContext } from '@/lib/db';
import { createSession, hashPassword } from '@/lib/auth/session';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { slugify, generateOpaqueToken, hmacSha256 } from '@/lib/utils';
import { writeAuditLog } from '@/lib/audit';
import { checkRateLimit, getClientIp, validatePasswordStrength } from '@/lib/security';
import { env } from '@/lib/env';
import { sendVerificationEmail } from '@/lib/email/mailer';

const RegisterSchema = z.object({
  mode: z.enum(['customer', 'restaurant']),
  fullName: z.string().min(2).max(100),
  email: z.string().email(),
  phone: z.string().min(6).max(24),
  password: z.string().min(8).max(128),
  restaurantName: z.string().min(2).max(120).optional(),
  city: z.string().max(80).optional(),
  address: z.string().max(240).optional(),
  planCode: z.enum(['starter', 'growth', 'pro']).optional().default('starter'),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    checkRateLimit(`register:ip:${ip}`, 5, 3_600_000, 'Too many registration attempts. Try again in 1 hour.');

    const body = RegisterSchema.parse(await req.json());
    const email = body.email.trim().toLowerCase();

    // Enforce strong password
    validatePasswordStrength(body.password);

    const { rows: existing } = await rawQuery<{ id: string }>(
      `SELECT id FROM users WHERE LOWER(email) = $1 OR phone = $2 LIMIT 1`,
      [email, body.phone.trim()]
    );
    if (existing.length > 0) {
      throw new DomainError('An account with this email or phone already exists', 409, 'ACCOUNT_EXISTS');
    }

    const passwordHash = await hashPassword(body.password);
    const { rows: [user] } = await rawQuery<{ id: string }>(
      `INSERT INTO users (email, phone, password_hash, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id`,
      [email, body.phone.trim(), passwordHash]
    );
    await rawQuery(
      `INSERT INTO user_profiles (user_id, full_name) VALUES ($1, $2)`,
      [user.id, body.fullName.trim()]
    );

    try {
      const rawVerifyToken = generateOpaqueToken(32);
      const tokenHash = hmacSha256(env.authJwtSecret, rawVerifyToken);
      await rawQuery(
        `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '24 hours')`,
        [user.id, tokenHash]
      );
      const verifyUrl = `${env.appUrl || 'http://localhost:3000'}/verify-email?token=${rawVerifyToken}`;
      await sendVerificationEmail({ to: email, fullName: body.fullName.trim(), verifyUrl });
    } catch {
      // Verification email failure must not block registration
    }

    if (body.mode === 'customer') {
      await createSession({ userId: user.id, twoFaVerified: true });
      return NextResponse.json({ ok: true, mode: 'customer', userId: user.id }, { status: 201 });
    }

    if (!body.restaurantName?.trim()) {
      throw new DomainError('Restaurant name is required for restaurant onboarding', 400, 'RESTAURANT_NAME_REQUIRED');
    }

    let baseSlug = slugify(body.restaurantName) || 'restaurant';
    const { rows: slugExists } = await rawQuery<{ id: string }>(
      `SELECT id FROM restaurants WHERE slug = $1`,
      [baseSlug]
    );
    if (slugExists.length > 0) {
      baseSlug = `${baseSlug}-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    const { rows: planVer } = await rawQuery<{ id: string }>(
      `SELECT pv.id FROM plan_versions pv
       JOIN subscription_plans sp ON sp.id = pv.plan_id
       WHERE sp.code = $1 AND pv.is_current = TRUE LIMIT 1`,
      [body.planCode]
    );
    const planVersionId = planVer[0]?.id;
    if (!planVersionId) throw new DomainError('Selected plan unavailable', 400, 'PLAN_UNAVAILABLE');

    const { rows: [rest] } = await rawQuery<{ id: string; slug: string }>(
      `INSERT INTO restaurants (
         slug, name, owner_user_id, email, phone, address, city, onboarding_status, operational_status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending_verification', 'open')
       RETURNING id, slug`,
      [baseSlug, body.restaurantName.trim(), user.id, email, body.phone.trim(), body.address ?? null, body.city ?? 'Dhaka']
    );

    await withTenantContext(rest.id, async (db) => {
      await db.query(`INSERT INTO restaurant_settings (restaurant_id) VALUES ($1)`, [rest.id]);
      await db.query(
        `INSERT INTO subscriptions (restaurant_id, plan_version_id, billing_cycle, status, trial_ends_at, current_period_end)
         VALUES ($1, $2, 'monthly', 'trial', NOW() + INTERVAL '14 days', NOW() + INTERVAL '14 days')`,
        [rest.id, planVersionId]
      );
      await db.query(
        `INSERT INTO restaurant_memberships (restaurant_id, user_id, role_code, status)
         VALUES ($1, $2, 'owner', 'active')`,
        [rest.id, user.id]
      );
      await db.query(
        `INSERT INTO kitchen_stations (restaurant_id, code, name) VALUES
         ($1, 'kitchen', 'Main Kitchen'), ($1, 'drinks', 'Beverage Bar')`,
        [rest.id]
      );
      await db.query(
        `INSERT INTO restaurant_branches (restaurant_id, code, name, address, city, phone, is_main, is_active)
         VALUES ($1, 'MAIN', $2, $3, $4, $5, TRUE, TRUE)`,
        [rest.id, `${(body.restaurantName ?? 'Restaurant').trim()} - Main Branch`, body.address ?? null, body.city ?? 'Dhaka', body.phone.trim()]
      );
    });

    await withPlatformContext(async (db) => {
      await writeAuditLog(db, {
        restaurantId: rest.id,
        actorUserId: user.id,
        actorRole: 'owner',
        action: 'restaurant.registered',
        entityType: 'restaurant',
        entityId: rest.id,
        afterData: { slug: rest.slug, name: body.restaurantName, planCode: body.planCode },
      });
    });

    await createSession({ userId: user.id, activeRestaurantId: rest.id, twoFaVerified: true });

    return NextResponse.json(
      {
        ok: true,
        mode: 'restaurant',
        restaurantId: rest.id,
        slug: rest.slug,
        onboardingStatus: 'pending_verification',
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
