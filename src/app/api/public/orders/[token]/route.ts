import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withPublicContext, withTenantContext } from '@/lib/db';
import { hmacSha256 } from '@/lib/utils';
import { env } from '@/lib/env';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { transitionOrderStatus } from '@/lib/orders/engine';
import { realtimeBus } from '@/lib/realtime/bus';
import { checkRateLimit, getClientIp } from '@/lib/security';
import crypto from 'crypto';

async function resolveAuthorizedOrder(rawToken: string) {
  const tokenHash = hmacSha256(env.orderTokenSecret, rawToken);
  const found = await withPublicContext(async (db) => {
    const { rows } = await db.query<{
      restaurant_id: string;
      order_id: string;
      expires_at: string;
    }>(`SELECT * FROM resolve_order_access_token($1)`, [tokenHash]);
    return rows[0] ?? null;
  });
  if (!found || new Date(found.expires_at) < new Date()) {
    throw new DomainError('Order tracking token invalid or expired', 404, 'INVALID_ORDER_TOKEN');
  }
  return found;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const auth = await resolveAuthorizedOrder(token);

    const data = await withTenantContext(auth.restaurant_id, async (db) => {
      const { rows: orderRows } = await db.query(
        `SELECT o.id, o.restaurant_id, r.name AS restaurant_name, r.slug AS restaurant_slug,
                o.token_number, o.order_source, o.status, o.payment_status, o.payment_method,
                o.serving_mode, o.subtotal_poisha, o.discount_poisha, o.tax_poisha,
                o.service_charge_poisha, o.total_poisha, o.estimated_prep_minutes,
                o.estimated_ready_at, o.created_at, o.accepted_at, o.preparing_at,
                o.ready_at, o.collected_at, o.cancelled_at, o.cancellation_reason,
                t.table_number, t.display_name AS table_name
         FROM orders o
         JOIN restaurants r ON r.id = o.restaurant_id
         LEFT JOIN restaurant_tables t ON t.id = o.table_id
         WHERE o.restaurant_id = $1 AND o.id = $2 LIMIT 1`,
        [auth.restaurant_id, auth.order_id]
      );
      if (orderRows.length === 0) throw new DomainError('Order not found', 404, 'ORDER_NOT_FOUND');

      const { rows: items } = await db.query(
        `SELECT id, item_name_snapshot, variant_name_snapshot, unit_price_poisha, quantity,
                modifiers_total_poisha, line_total_poisha, item_status, special_instructions
         FROM order_items WHERE restaurant_id = $1 AND order_id = $2 ORDER BY created_at ASC`,
        [auth.restaurant_id, auth.order_id]
      );

      const { rows: history } = await db.query(
        `SELECT previous_status, new_status, reason, eta_before, eta_after, created_at
         FROM order_status_history WHERE restaurant_id = $1 AND order_id = $2 ORDER BY created_at ASC`,
        [auth.restaurant_id, auth.order_id]
      );

      const { rows: notifications } = await db.query(
        `SELECT id, event_type, title, body, created_at
         FROM notifications WHERE restaurant_id = $1 AND order_id = $2 ORDER BY created_at DESC LIMIT 15`,
        [auth.restaurant_id, auth.order_id]
      );

      const { rows: pings } = await db.query(
        `SELECT id, status, reason, created_at FROM order_pings
         WHERE restaurant_id = $1 AND order_id = $2 ORDER BY created_at DESC LIMIT 3`,
        [auth.restaurant_id, auth.order_id]
      );

      return {
        order: orderRows[0],
        items,
        history,
        notifications,
        pings,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const CustomerOrderActionSchema = z.object({
  action: z.enum(['ping', 'cancel']),
  reason: z.string().max(240).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const ip = getClientIp(req);
    checkRateLimit(`order_action:ip:${ip}`, 30, 60_000, 'Too many requests. Please slow down.');

    const { token } = await context.params;
    checkRateLimit(`order_action:token:${token}`, 10, 60_000, 'Too many requests on this order.');
    const auth = await resolveAuthorizedOrder(token);
    const body = CustomerOrderActionSchema.parse(await req.json());

    const result = await withTenantContext(auth.restaurant_id, async (db) => {
      if (body.action === 'cancel') {
        const { rows: ord } = await db.query<{ status: string }>(
          `SELECT status FROM orders WHERE restaurant_id = $1 AND id = $2 LIMIT 1`,
          [auth.restaurant_id, auth.order_id]
        );
        if (!ord[0] || !['submitted', 'awaiting_verification'].includes(ord[0].status)) {
          throw new DomainError(
            'Order is already accepted by the kitchen. Please ask staff to cancel.',
            409,
            'CANNOT_CANCEL_AFTER_ACCEPT'
          );
        }
        return transitionOrderStatus(db, {
          restaurantId: auth.restaurant_id,
          orderId: auth.order_id,
          nextStatus: 'cancelled',
          actorRole: 'customer',
          reason: body.reason || 'Cancelled by customer before acceptance',
          cancellationSource: 'customer',
        });
      }

      // Ping / Expedite with cooldown & max active ping guard
      const { rows: [settings] } = await db.query<{ ping_cooldown_seconds: number }>(
        `SELECT ping_cooldown_seconds FROM restaurant_settings WHERE restaurant_id = $1`,
        [auth.restaurant_id]
      );
      const cooldown = settings?.ping_cooldown_seconds ?? 180;

      const { rows: recentPings } = await db.query<{ id: string; status: string; created_at: string }>(
        `SELECT id, status, created_at FROM order_pings
         WHERE restaurant_id = $1 AND order_id = $2
         ORDER BY created_at DESC LIMIT 1`,
        [auth.restaurant_id, auth.order_id]
      );
      if (recentPings.length > 0) {
        const last = recentPings[0];
        if (last.status === 'active') {
          throw new DomainError('Your previous ping is still active with the kitchen.', 429, 'PING_ACTIVE');
        }
        const elapsedSec = (Date.now() - new Date(last.created_at).getTime()) / 1000;
        if (elapsedSec < cooldown) {
          const waitSec = Math.ceil(cooldown - elapsedSec);
          throw new DomainError(`Please wait ${waitSec}s before pinging again.`, 429, 'PING_COOLDOWN');
        }
      }

      const { rows: [ord] } = await db.query<{ token_number: string; status: string }>(
        `SELECT token_number, status FROM orders WHERE restaurant_id = $1 AND id = $2`,
        [auth.restaurant_id, auth.order_id]
      );
      if (!ord || ['completed', 'collected', 'cancelled', 'rejected'].includes(ord.status)) {
        throw new DomainError('Cannot ping an order in terminal state', 409, 'ORDER_TERMINAL');
      }

      const { rows: [ping] } = await db.query<{ id: string }>(
        `INSERT INTO order_pings (restaurant_id, order_id, pinged_by_role, reason)
         VALUES ($1, $2, 'customer', $3) RETURNING id`,
        [auth.restaurant_id, auth.order_id, body.reason || 'Customer requesting status update']
      );

      realtimeBus.publish({
        eventId: crypto.randomUUID(),
        restaurantId: auth.restaurant_id,
        type: 'OrderPinged',
        orderId: auth.order_id,
        version: 1,
        timestamp: new Date().toISOString(),
        data: { pingId: ping.id, tokenNumber: ord.token_number, reason: body.reason || 'Status check' },
      });

      return { ok: true, pingId: ping.id };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
