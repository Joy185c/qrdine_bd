import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { GUEST_COOKIE_NAME } from '@/lib/auth/session';
import { withPublicContext, withTenantContext } from '@/lib/db';
import { hmacSha256 } from '@/lib/utils';
import { env } from '@/lib/env';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { realtimeBus } from '@/lib/realtime/bus';
import crypto from 'crypto';

const ServiceRequestSchema = z.object({
  restaurantId: z.string().uuid(),
  tableId: z.string().uuid(),
  requestType: z.enum(['call_waiter', 'water', 'bill', 'cutlery', 'other']),
  note: z.string().max(240).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const body = ServiceRequestSchema.parse(await req.json());
    const cookieStore = await cookies();
    const rawGuestToken = cookieStore.get(GUEST_COOKIE_NAME)?.value;
    let guestSessionId: string | null = null;

    if (rawGuestToken) {
      const tokenHash = hmacSha256(env.qrSigningSecret, rawGuestToken);
      const gs = await withPublicContext(async (db) => {
        const { rows } = await db.query<{ session_id: string; restaurant_id: string }>(
          `SELECT session_id, restaurant_id FROM resolve_guest_session_token($1)`,
          [tokenHash]
        );
        return rows[0] ?? null;
      });
      if (gs && gs.restaurant_id === body.restaurantId) guestSessionId = gs.session_id;
    }

    const reqId = await withTenantContext(body.restaurantId, async (db) => {
      const { rows: tbl } = await db.query<{ id: string; table_number: string }>(
        `SELECT id, table_number FROM restaurant_tables WHERE restaurant_id = $1 AND id = $2 AND is_active = TRUE`,
        [body.restaurantId, body.tableId]
      );
      if (tbl.length === 0) throw new DomainError('Invalid table', 404, 'INVALID_TABLE');

      const { rows: [created] } = await db.query<{ id: string }>(
        `INSERT INTO service_requests (restaurant_id, table_id, guest_session_id, request_type, note)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [body.restaurantId, body.tableId, guestSessionId, body.requestType, body.note ?? null]
      );

      await db.query(
        `UPDATE restaurant_tables SET status = 'needs_service', updated_at = NOW() WHERE restaurant_id = $1 AND id = $2`,
        [body.restaurantId, body.tableId]
      );

      realtimeBus.publish({
        eventId: crypto.randomUUID(),
        restaurantId: body.restaurantId,
        type: 'ServiceRequestCreated',
        version: 1,
        timestamp: new Date().toISOString(),
        data: { id: created.id, tableNumber: tbl[0].table_number, requestType: body.requestType },
      });

      return created.id;
    });

    return NextResponse.json({ ok: true, id: reqId }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
