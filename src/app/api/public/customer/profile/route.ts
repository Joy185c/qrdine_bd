import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  SESSION_COOKIE_NAME,
  hashPassword,
  requireAuth,
  verifyPassword,
} from '@/lib/auth/session';
import { withPlatformContext, withTenantContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { validatePasswordStrength } from '@/lib/security';
import {
  ensureTenantCustomerProfile,
  getCustomerVerifiedStatus,
  updateCustomerMarketingConsent,
} from '@/lib/customers/identity';

export async function GET() {
  try {
    const ctx = await requireAuth();
    const data = await withPlatformContext(async (db) => {
      const verifiedStatus = await getCustomerVerifiedStatus(db, ctx.userId);
      const { rows: [profile] } = await db.query<{
        full_name: string;
        avatar_url: string | null;
        whatsapp_number: string | null;
        preferred_language: string;
        default_city: string | null;
        dietary_notes: string | null;
        marketing_consent_updated_at: string | null;
      }>(
        `SELECT full_name, avatar_url, whatsapp_number, preferred_language,
                default_city, dietary_notes, marketing_consent_updated_at
         FROM user_profiles WHERE user_id = $1 LIMIT 1`,
        [ctx.userId]
      );

      const { rows: tenantProfiles } = await db.query<{
        customer_id: string;
        restaurant_id: string;
        restaurant_name: string;
        restaurant_slug: string;
        display_name: string | null;
        phone: string | null;
        marketing_opt_in: boolean;
        dietary_preferences: unknown;
        spice_preference: number | null;
        notes: string | null;
        total_orders: number;
        total_spent_poisha: string;
        last_order_at: string | null;
      }>(
        `SELECT c.id AS customer_id, c.restaurant_id, r.name AS restaurant_name, r.slug AS restaurant_slug,
                c.display_name, c.phone, c.marketing_opt_in, c.dietary_preferences,
                c.spice_preference, c.notes, c.total_orders, c.total_spent_poisha::text, c.last_order_at
         FROM customers c
         JOIN restaurants r ON r.id = c.restaurant_id
         WHERE c.user_id = $1
         ORDER BY c.updated_at DESC`,
        [ctx.userId]
      );

      const { rows: sessions } = await db.query<{
        id: string;
        ip_address: string | null;
        user_agent: string | null;
        created_at: string;
        expires_at: string;
        token_jti: string;
      }>(
        `SELECT id, ip_address, user_agent, created_at, expires_at, token_jti
         FROM user_sessions
         WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
         ORDER BY created_at DESC`,
        [ctx.userId]
      );

      return {
        identity: verifiedStatus,
        globalProfile: profile ?? null,
        tenantProfiles: tenantProfiles.map((tp) => ({
          ...tp,
          total_spent_poisha: Number(tp.total_spent_poisha || 0),
        })),
        sessions: sessions.map((s) => ({
          id: s.id,
          ipAddress: s.ip_address,
          userAgent: s.user_agent,
          createdAt: s.created_at,
          expiresAt: s.expires_at,
          isCurrent: s.token_jti === ctx.tokenJti,
        })),
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchProfileSchema = z.discriminatedUnion('scope', [
  z.object({
    scope: z.literal('global'),
    fullName: z.string().min(2).max(100),
    phone: z.string().min(6).max(24).optional().nullable(),
    whatsappNumber: z.string().max(24).optional().nullable(),
    preferredLanguage: z.enum(['en', 'bn']).optional(),
    defaultCity: z.string().max(80).optional().nullable(),
    dietaryNotes: z.string().max(300).optional().nullable(),
  }),
  z.object({
    scope: z.literal('tenant'),
    restaurantId: z.string().uuid(),
    displayName: z.string().min(2).max(100).optional(),
    dietaryPreferences: z.array(z.string().max(40)).max(10).optional(),
    spicePreference: z.number().int().min(0).max(3).optional(),
    notes: z.string().max(300).optional().nullable(),
    marketingOptIn: z.boolean().optional(),
  }),
]);

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const body = PatchProfileSchema.parse(await req.json());

    if (body.scope === 'global') {
      await withPlatformContext(async (db) => {
        await db.query(
          `UPDATE user_profiles
           SET full_name = $1,
               whatsapp_number = $2,
               preferred_language = COALESCE($3, preferred_language),
               default_city = $4,
               dietary_notes = $5,
               updated_at = NOW()
           WHERE user_id = $6`,
          [
            body.fullName.trim(),
            body.whatsappNumber?.trim() || null,
            body.preferredLanguage ?? null,
            body.defaultCity?.trim() || null,
            body.dietaryNotes?.trim() || null,
            ctx.userId,
          ]
        );
        if (body.phone !== undefined) {
          const cleanPhone = body.phone?.trim() || null;
          if (cleanPhone) {
            const { rows: conflict } = await db.query(
              `SELECT id FROM users WHERE phone = $1 AND id != $2 LIMIT 1`,
              [cleanPhone, ctx.userId]
            );
            if (conflict.length > 0) {
              throw new DomainError('Phone number is already linked to another account.', 409, 'PHONE_EXISTS');
            }
          }
          await db.query(`UPDATE users SET phone = $1, updated_at = NOW() WHERE id = $2`, [
            cleanPhone,
            ctx.userId,
          ]);
        }
      });
      return NextResponse.json({ ok: true });
    }

    await withTenantContext(body.restaurantId, async (db) => {
      const { customerId } = await ensureTenantCustomerProfile(db, {
        restaurantId: body.restaurantId,
        userId: ctx.userId,
        displayName: body.displayName,
      });

      await db.query(
        `UPDATE customers
         SET display_name = COALESCE($1, display_name),
             dietary_preferences = COALESCE($2::jsonb, dietary_preferences),
             spice_preference = COALESCE($3, spice_preference),
             notes = $4,
             updated_at = NOW()
         WHERE restaurant_id = $5 AND id = $6`,
        [
          body.displayName?.trim() || null,
          body.dietaryPreferences ? JSON.stringify(body.dietaryPreferences) : null,
          body.spicePreference ?? null,
          body.notes !== undefined ? body.notes?.trim() || null : null,
          body.restaurantId,
          customerId,
        ]
      );

      if (body.marketingOptIn !== undefined) {
        await updateCustomerMarketingConsent(db, {
          restaurantId: body.restaurantId,
          userId: ctx.userId,
          optIn: body.marketingOptIn,
          source: 'customer_profile_settings',
        });
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

const SecurityActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('change_password'),
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  }),
  z.object({
    action: z.literal('revoke_other_sessions'),
  }),
  z.object({
    action: z.literal('deactivate_account'),
    confirmText: z.literal('DEACTIVATE'),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const body = SecurityActionSchema.parse(await req.json());

    if (body.action === 'change_password') {
      validatePasswordStrength(body.newPassword);
      await withPlatformContext(async (db) => {
        const { rows: [u] } = await db.query<{ password_hash: string | null }>(
          `SELECT password_hash FROM users WHERE id = $1 LIMIT 1`,
          [ctx.userId]
        );
        if (!u?.password_hash) {
          throw new DomainError('Password login is not enabled for this account.', 400, 'NO_PASSWORD');
        }
        const ok = await verifyPassword(body.currentPassword, u.password_hash);
        if (!ok) {
          throw new DomainError('Current password is incorrect.', 401, 'INVALID_PASSWORD');
        }
        const nextHash = await hashPassword(body.newPassword);
        await db.query(`UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`, [
          nextHash,
          ctx.userId,
        ]);
      });
      return NextResponse.json({ ok: true, message: 'Password updated successfully.' });
    }

    if (body.action === 'revoke_other_sessions') {
      await withPlatformContext(async (db) => {
        await db.query(
          `UPDATE user_sessions SET revoked_at = NOW()
           WHERE user_id = $1 AND token_jti != $2 AND revoked_at IS NULL`,
          [ctx.userId, ctx.tokenJti]
        );
      });
      return NextResponse.json({ ok: true, message: 'All other active sessions revoked.' });
    }

    // deactivate_account (soft-deactivate + revoke all sessions + privacy audit)
    await withPlatformContext(async (db) => {
      await db.query(`UPDATE users SET is_active = FALSE, updated_at = NOW() WHERE id = $1`, [ctx.userId]);
      await db.query(
        `UPDATE user_profiles SET account_deactivated_at = NOW(), updated_at = NOW() WHERE user_id = $1`,
        [ctx.userId]
      );
      await db.query(`UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [
        ctx.userId,
      ]);
      await db.query(
        `INSERT INTO customer_consent_audit (user_id, consent_type, granted, source)
         VALUES ($1, 'account_deactivation', FALSE, 'customer_portal')`,
        [ctx.userId]
      );
    });

    const resp = NextResponse.json({ ok: true, deactivated: true });
    resp.cookies.delete(SESSION_COOKIE_NAME);
    return resp;
  } catch (err) {
    return handleApiError(err);
  }
}
