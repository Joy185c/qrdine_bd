import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { transitionOrderStatus } from '@/lib/orders/engine';
import { writeAuditLog } from '@/lib/audit';
import { realtimeBus } from '@/lib/realtime/bus';
import crypto from 'crypto';

const PatchOrderSchema = z.object({
  action: z.enum(['transition', 'adjust_eta', 'set_priority', 'ack_ping']),
  nextStatus: z
    .enum([
      'accepted',
      'preparing',
      'delayed',
      'ready',
      'collected',
      'completed',
      'rejected',
      'cancelled',
    ])
    .optional(),
  reason: z.string().max(300).optional(),
  etaMinutes: z.number().int().min(1).max(180).optional(),
  priority: z.number().int().min(0).max(2).optional(),
  pingId: z.string().uuid().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: orderId } = await context.params;
    const body = PatchOrderSchema.parse(await req.json());

    const requiredPerm =
      body.action === 'set_priority'
        ? 'orders.priority'
        : body.action === 'ack_ping'
          ? 'orders.ping_ack'
          : body.nextStatus === 'cancelled' || body.nextStatus === 'rejected'
            ? 'orders.cancel'
            : 'orders.status';

    const ctx = await requireTenantAuth([requiredPerm]);

    const result = await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'transition') {
        if (!body.nextStatus) throw new DomainError('nextStatus required', 400, 'MISSING_STATUS');
        return transitionOrderStatus(db, {
          restaurantId: ctx.restaurantId,
          orderId,
          nextStatus: body.nextStatus,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          reason: body.reason,
          cancellationSource: 'staff',
          etaMinutesAdjustment: body.etaMinutes,
        });
      }

      if (body.action === 'adjust_eta') {
        if (!body.etaMinutes) throw new DomainError('etaMinutes required', 400, 'MISSING_ETA');
        const { rows: [ord] } = await db.query<{
          token_number: string;
          estimated_ready_at: string | null;
          customer_user_id: string | null;
          guest_session_id: string | null;
        }>(
          `SELECT token_number, estimated_ready_at, customer_user_id, guest_session_id FROM orders
           WHERE restaurant_id = $1 AND id = $2 FOR UPDATE`,
          [ctx.restaurantId, orderId]
        );
        if (!ord) throw new DomainError('Order not found', 404, 'ORDER_NOT_FOUND');

        const newEta = new Date(Date.now() + body.etaMinutes * 60 * 1000);
        await db.query(
          `UPDATE orders SET estimated_prep_minutes = $1, estimated_ready_at = $2, updated_at = NOW()
           WHERE restaurant_id = $3 AND id = $4`,
          [body.etaMinutes, newEta, ctx.restaurantId, orderId]
        );
        await db.query(
          `INSERT INTO order_status_history (restaurant_id, order_id, previous_status, new_status, changed_by_user_id, changed_by_role, reason, eta_before, eta_after)
           VALUES ($1, $2, 'eta_update', 'eta_update', $3, $4, $5, $6, $7)`,
          [ctx.restaurantId, orderId, ctx.userId, ctx.roleCode, body.reason || 'Kitchen ETA updated', ord.estimated_ready_at, newEta]
        );
        await db.query(
          `INSERT INTO notifications (restaurant_id, user_id, guest_session_id, order_id, channel, event_type, title, body)
           VALUES ($1, $2, $3, $4, 'in_app', 'OrderEtaUpdated', $5, $6)`,
          [
            ctx.restaurantId,
            ord.customer_user_id,
            ord.guest_session_id,
            orderId,
            `Order #${ord.token_number} ETA Updated`,
            `Updated estimated ready time: ~${body.etaMinutes} minutes.`,
          ]
        );

        realtimeBus.publish({
          eventId: crypto.randomUUID(),
          restaurantId: ctx.restaurantId,
          type: 'OrderEtaUpdated',
          orderId,
          version: 1,
          timestamp: new Date().toISOString(),
          data: { tokenNumber: ord.token_number, estimatedReadyAt: newEta.toISOString(), etaMinutes: body.etaMinutes },
        });
        return { ok: true, estimatedReadyAt: newEta.toISOString() };
      }

      if (body.action === 'set_priority') {
        const prio = body.priority ?? 1;
        await db.query(
          `UPDATE orders SET priority = $1, updated_at = NOW() WHERE restaurant_id = $2 AND id = $3`,
          [prio, ctx.restaurantId, orderId]
        );
        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'order.priority_changed',
          entityType: 'order',
          entityId: orderId,
          reason: body.reason || 'Manual priority override',
          afterData: { priority: prio },
        });
        return { ok: true, priority: prio };
      }

      if (body.action === 'ack_ping') {
        await db.query(
          `UPDATE order_pings SET status = 'acknowledged', acknowledged_by = $1, acknowledged_at = NOW()
           WHERE restaurant_id = $2 AND order_id = $3 AND status = 'active'`,
          [ctx.userId, ctx.restaurantId, orderId]
        );
        realtimeBus.publish({
          eventId: crypto.randomUUID(),
          restaurantId: ctx.restaurantId,
          type: 'OrderPingAcknowledged',
          orderId,
          version: 1,
          timestamp: new Date().toISOString(),
          data: { orderId },
        });
        return { ok: true };
      }

      return { ok: true };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
