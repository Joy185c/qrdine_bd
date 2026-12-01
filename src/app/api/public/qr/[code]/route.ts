import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { withPublicContext, withTenantContext } from '@/lib/db';
import { GUEST_COOKIE_NAME } from '@/lib/auth/session';
import { generateOpaqueToken, hmacSha256 } from '@/lib/utils';
import { env } from '@/lib/env';
import { handleApiError, DomainError } from '@/lib/api-helpers';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    if (!code || code.length < 4) {
      throw new DomainError('Invalid QR code', 400, 'INVALID_QR');
    }

    const qrCtx = await withPublicContext(async (db) => {
      const { rows } = await db.query<{
        qr_id: string;
        restaurant_id: string;
        restaurant_slug: string;
        restaurant_name: string;
        onboarding_status: string;
        operational_status: string;
        table_id: string | null;
        table_number: string | null;
        table_display_name: string | null;
        qr_type: string;
        is_active: boolean;
      }>(`SELECT * FROM resolve_qr_context($1)`, [code]);
      return rows[0] ?? null;
    });

    if (!qrCtx || !qrCtx.is_active) {
      return NextResponse.json(
        {
          valid: false,
          code: 'QR_DEACTIVATED',
          message: 'This QR code has been deactivated or replaced. Please ask staff or scan the current table QR.',
        },
        { status: 404 }
      );
    }

    if (qrCtx.onboarding_status !== 'approved') {
      return NextResponse.json(
        {
          valid: false,
          code: 'RESTAURANT_UNAVAILABLE',
          restaurantName: qrCtx.restaurant_name,
          message: 'This restaurant is currently unavailable.',
        },
        { status: 403 }
      );
    }

    const cookieStore = await cookies();
    const existingRawToken = cookieStore.get(GUEST_COOKIE_NAME)?.value;
    let guestSessionId: string | null = null;
    let rawGuestToken = existingRawToken;

    if (existingRawToken) {
      const existingHash = hmacSha256(env.qrSigningSecret, existingRawToken);
      const found = await withPublicContext(async (db) => {
        const { rows } = await db.query<{
          session_id: string;
          restaurant_id: string;
          table_id: string | null;
          expires_at: string;
        }>(`SELECT * FROM resolve_guest_session_token($1)`, [existingHash]);
        return rows[0] ?? null;
      });
      if (
        found &&
        found.restaurant_id === qrCtx.restaurant_id &&
        new Date(found.expires_at) > new Date() &&
        found.table_id === qrCtx.table_id
      ) {
        guestSessionId = found.session_id;
      }
    }

    await withTenantContext(qrCtx.restaurant_id, async (db) => {
      await db.query(`UPDATE qr_tokens SET last_scanned_at = NOW() WHERE restaurant_id = $1 AND id = $2`, [
        qrCtx.restaurant_id,
        qrCtx.qr_id,
      ]);

      if (!guestSessionId) {
        rawGuestToken = generateOpaqueToken(24);
        const tokenHash = hmacSha256(env.qrSigningSecret, rawGuestToken);
        const channel = qrCtx.qr_type === 'counter' ? 'counter_qr' : 'table_qr';
        const { rows: [gs] } = await db.query<{ id: string }>(
          `INSERT INTO guest_sessions (restaurant_id, table_id, session_token_hash, channel, display_label)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [
            qrCtx.restaurant_id,
            qrCtx.table_id,
            tokenHash,
            channel,
            qrCtx.table_display_name ?? 'Counter Guest',
          ]
        );
        guestSessionId = gs.id;
      } else {
        await db.query(
          `UPDATE guest_sessions SET last_active_at = NOW() WHERE restaurant_id = $1 AND id = $2`,
          [qrCtx.restaurant_id, guestSessionId]
        );
      }
    });

    const resp = NextResponse.json({
      valid: true,
      restaurantId: qrCtx.restaurant_id,
      restaurantSlug: qrCtx.restaurant_slug,
      restaurantName: qrCtx.restaurant_name,
      operationalStatus: qrCtx.operational_status,
      qrType: qrCtx.qr_type,
      tableId: qrCtx.table_id,
      tableNumber: qrCtx.table_number,
      tableDisplayName: qrCtx.table_display_name,
      guestSessionId,
    });

    if (rawGuestToken) {
      resp.cookies.set(GUEST_COOKIE_NAME, rawGuestToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.nodeEnv === 'production',
        path: '/',
        maxAge: 60 * 60 * 12,
      });
    }

    return resp;
  } catch (err) {
    return handleApiError(err);
  }
}
