import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { transitionOrderStatus } from '@/lib/orders/engine';
import { isPlatformModuleEnabled } from '@/lib/platform-config';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['kds.operate']);
    if (!(await isPlatformModuleEnabled('kds'))) {
      throw new DomainError(
        'Kitchen Display System (KDS) is temporarily disabled by platform administration.',
        503,
        'PLATFORM_MODULE_DISABLED'
      );
    }
    const station = req.nextUrl.searchParams.get('station') ?? '';

    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: stations } = await db.query(
        `SELECT code, name FROM kitchen_stations WHERE restaurant_id = $1 AND is_active = TRUE ORDER BY name ASC`,
        [ctx.restaurantId]
      );

      const { rows: orders } = await db.query(
        `SELECT o.id, o.token_number, o.order_source, o.status, o.payment_status, o.payment_method,
                o.priority, o.notes, o.estimated_prep_minutes, o.estimated_ready_at, o.created_at,
                t.table_number, t.display_name AS table_name,
                EXISTS (SELECT 1 FROM order_pings p WHERE p.order_id = o.id AND p.status = 'active') AS has_active_ping
         FROM orders o
         LEFT JOIN restaurant_tables t ON t.id = o.table_id
         WHERE o.restaurant_id = $1
           AND o.status IN ('submitted', 'awaiting_verification', 'accepted', 'preparing', 'delayed', 'ready')
         ORDER BY o.priority DESC, o.created_at ASC`,
        [ctx.restaurantId]
      );

      const orderIds = orders.map((o) => o.id as string);
      let items: Array<Record<string, unknown>> = [];
      if (orderIds.length > 0) {
        const res = await db.query(
          `SELECT oi.id, oi.order_id, oi.item_name_snapshot, oi.variant_name_snapshot,
                  oi.quantity, oi.station_code, oi.item_status, oi.special_instructions,
                  COALESCE(
                    (SELECT json_agg(m.modifier_name_snapshot) FROM order_item_modifiers m WHERE m.order_item_id = oi.id),
                    '[]'::json
                  ) AS modifiers
           FROM order_items oi
           WHERE oi.restaurant_id = $1 AND oi.order_id = ANY($2::uuid[])
             AND ($3 = '' OR oi.station_code = $3)
           ORDER BY oi.created_at ASC`,
          [ctx.restaurantId, orderIds, station]
        );
        items = res.rows;
      }

      const filteredOrders = station
        ? orders.filter((o) => items.some((i) => i.order_id === o.id))
        : orders;

      const { rows: activePings } = await db.query(
        `SELECT p.id, p.order_id, p.reason, p.created_at, o.token_number
         FROM order_pings p
         JOIN orders o ON o.id = p.order_id
         WHERE p.restaurant_id = $1 AND p.status = 'active'
         ORDER BY p.created_at DESC`,
        [ctx.restaurantId]
      );

      return {
        stations,
        orders: filteredOrders.map((o) => ({
          ...o,
          items: items.filter((i) => i.order_id === o.id),
        })),
        activePings,
        serverTime: new Date().toISOString(),
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const KdsItemActionSchema = z.object({
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid().optional(),
  itemStatus: z.enum(['pending', 'preparing', 'ready']).optional(),
  nextOrderStatus: z.enum(['accepted', 'preparing', 'delayed', 'ready', 'collected']).optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['kds.operate']);
    const body = KdsItemActionSchema.parse(await req.json());

    const result = await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.orderItemId && body.itemStatus) {
        await db.query(
          `UPDATE order_items SET item_status = $1 WHERE restaurant_id = $2 AND id = $3 AND order_id = $4`,
          [body.itemStatus, ctx.restaurantId, body.orderItemId, body.orderId]
        );
        await db.query(
          `UPDATE order_station_items SET status = $1, updated_at = NOW() WHERE restaurant_id = $2 AND order_item_id = $3`,
          [body.itemStatus, ctx.restaurantId, body.orderItemId]
        );
        return { ok: true, itemStatus: body.itemStatus };
      }

      if (body.nextOrderStatus) {
        if (body.nextOrderStatus === 'ready') {
          await db.query(
            `UPDATE order_items SET item_status = 'ready' WHERE restaurant_id = $1 AND order_id = $2 AND item_status != 'cancelled'`,
            [ctx.restaurantId, body.orderId]
          );
        }
        return transitionOrderStatus(db, {
          restaurantId: ctx.restaurantId,
          orderId: body.orderId,
          nextStatus: body.nextOrderStatus,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
        });
      }

      return { ok: true };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
