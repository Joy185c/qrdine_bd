import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthContext, requireAuth } from '@/lib/auth/session';
import { rawQuery } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';

export async function GET() {
  try {
    const ctx = await getAuthContext();
    if (!ctx) return NextResponse.json({ authenticated: false, user: null });

    const { rows: sessions } = await rawQuery<{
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

    return NextResponse.json({
      authenticated: true,
      user: {
        userId: ctx.userId,
        email: ctx.email,
        fullName: ctx.fullName,
        isSuperAdmin: ctx.isSuperAdmin,
        totpEnabled: ctx.totpEnabled,
        twoFaVerified: ctx.twoFaVerified,
        activeRestaurantId: ctx.activeRestaurantId,
        memberships: ctx.memberships,
        sessions: sessions.map((s) => ({
          id: s.id,
          ipAddress: s.ip_address,
          userAgent: s.user_agent,
          createdAt: s.created_at,
          expiresAt: s.expires_at,
          isCurrent: s.token_jti === ctx.tokenJti,
        })),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchMeSchema = z.object({
  activeRestaurantId: z.string().uuid().optional(),
  revokeSessionId: z.string().uuid().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const body = PatchMeSchema.parse(await req.json());

    if (body.activeRestaurantId) {
      const allowed = ctx.memberships.some((m) => m.restaurantId === body.activeRestaurantId);
      if (!allowed) throw new DomainError('Not a member of selected restaurant', 403, 'FORBIDDEN');
      await rawQuery(
        `UPDATE user_sessions SET active_restaurant_id = $1 WHERE id = $2`,
        [body.activeRestaurantId, ctx.sessionId]
      );
    }

    if (body.revokeSessionId) {
      await rawQuery(
        `UPDATE user_sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2`,
        [body.revokeSessionId, ctx.userId]
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
