import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { verifyCashPaymentByStaff } from '@/lib/payments/adapter';
import { writeAuditLog } from '@/lib/audit';
import { getBusinessDate } from '@/lib/utils';
import { reverseLoyaltyPointsForRefund } from '@/lib/loyalty/engine';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['orders.read']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: [rest] } = await db.query<{ timezone: string }>(`SELECT timezone FROM restaurants WHERE id = $1`, [ctx.restaurantId]);
      const bDate = getBusinessDate(rest.timezone, 4);

      const { rows: payments } = await db.query(
        `SELECT p.*, o.token_number, o.status AS order_status, o.order_source, o.customer_name
         FROM payments p
         JOIN orders o ON o.id = p.order_id
         WHERE p.restaurant_id = $1
         ORDER BY p.created_at DESC
         LIMIT 60`,
        [ctx.restaurantId]
      );

      const { rows: refunds } = await db.query(
        `SELECT rf.*, o.token_number, u1.email AS requested_by_email, u2.email AS approved_by_email
         FROM refunds rf
         JOIN orders o ON o.id = rf.order_id
         LEFT JOIN users u1 ON u1.id = rf.requested_by_user_id
         LEFT JOIN users u2 ON u2.id = rf.approved_by_user_id
         WHERE rf.restaurant_id = $1
         ORDER BY rf.created_at DESC LIMIT 40`,
        [ctx.restaurantId]
      );

      const { rows: closings } = await db.query(
        `SELECT dc.*, u.email AS closed_by_email
         FROM daily_closings dc
         LEFT JOIN users u ON u.id = dc.closed_by_user_id
         WHERE dc.restaurant_id = $1
         ORDER BY dc.business_date DESC LIMIT 14`,
        [ctx.restaurantId]
      );

      const { rows: [todaySummary] } = await db.query<{
        cash_sales_poisha: string;
        online_sales_poisha: string;
        refunds_poisha: string;
        gross_sales_poisha: string;
      }>(
        `SELECT
           COALESCE(SUM(CASE WHEN entry_type = 'sale_cash' THEN amount_poisha ELSE 0 END), 0)::text AS cash_sales_poisha,
           COALESCE(SUM(CASE WHEN entry_type = 'sale_online' THEN amount_poisha ELSE 0 END), 0)::text AS online_sales_poisha,
           COALESCE(SUM(CASE WHEN entry_type IN ('refund_cash', 'refund_online') THEN ABS(amount_poisha) ELSE 0 END), 0)::text AS refunds_poisha,
           COALESCE(SUM(CASE WHEN entry_type IN ('sale_cash', 'sale_online') THEN amount_poisha ELSE 0 END), 0)::text AS gross_sales_poisha
         FROM payment_ledger_entries
         WHERE restaurant_id = $1 AND business_date = $2`,
        [ctx.restaurantId, bDate]
      );

      return {
        businessDate: bDate,
        payments,
        refunds,
        closings,
        todaySummary: {
          cashSalesPoisha: Number(todaySummary.cash_sales_poisha),
          onlineSalesPoisha: Number(todaySummary.online_sales_poisha),
          refundsPoisha: Number(todaySummary.refunds_poisha),
          grossSalesPoisha: Number(todaySummary.gross_sales_poisha),
        },
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PaymentActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('verify_cash'),
    orderId: z.string().uuid(),
    receivedAmountPoisha: z.number().int().min(0),
    notes: z.string().max(240).optional(),
  }),
  z.object({
    action: z.literal('request_refund'),
    orderId: z.string().uuid(),
    amountPoisha: z.number().int().min(1),
    refundType: z.enum(['full', 'partial', 'void']).default('full'),
    reason: z.string().min(3).max(300),
    idempotencyKey: z.string().min(8).max(128),
  }),
  z.object({
    action: z.literal('approve_refund'),
    refundId: z.string().uuid(),
    decision: z.enum(['approve', 'reject']),
  }),
  z.object({
    action: z.literal('daily_closing'),
    openingCashPoisha: z.number().int().min(0),
    countedCashPoisha: z.number().int().min(0),
    varianceReason: z.string().max(300).optional(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const body = PaymentActionSchema.parse(await req.json());

    if (body.action === 'verify_cash') {
      const ctx = await requireTenantAuth(['payments.cash_verify']);
      const res = await verifyCashPaymentByStaff({
        restaurantId: ctx.restaurantId,
        orderId: body.orderId,
        staffUserId: ctx.userId,
        staffRole: ctx.roleCode,
        receivedAmountPoisha: body.receivedAmountPoisha,
        notes: body.notes,
      });
      return NextResponse.json({ ok: true, ...res });
    }

    if (body.action === 'request_refund') {
      const ctx = await requireTenantAuth(['payments.refund_request']);
      const res = await withTenantContext(ctx.restaurantId, async (db) => {
        const { rows: existing } = await db.query(
          `SELECT id, status FROM refunds WHERE restaurant_id = $1 AND idempotency_key = $2 LIMIT 1`,
          [ctx.restaurantId, body.idempotencyKey]
        );
        if (existing.length > 0) return { deduplicated: true, refund: existing[0] };

        const { rows: payRows } = await db.query<{
          id: string;
          amount_poisha: string;
          refunded_amount_poisha: string;
          status: string;
        }>(
          `SELECT id, amount_poisha, refunded_amount_poisha, status FROM payments
           WHERE restaurant_id = $1 AND order_id = $2 FOR UPDATE`,
          [ctx.restaurantId, body.orderId]
        );
        if (payRows.length === 0) throw new DomainError('Payment not found', 404, 'PAYMENT_NOT_FOUND');
        const pay = payRows[0];
        if (!['paid', 'partially_refunded'].includes(pay.status)) {
          throw new DomainError('Only paid orders can be refunded', 409, 'NOT_PAID');
        }
        const remaining = Number(pay.amount_poisha) - Number(pay.refunded_amount_poisha);
        if (body.amountPoisha > remaining) {
          throw new DomainError(`Refund exceeds remaining paid amount (max ${remaining / 100} BDT)`, 400, 'REFUND_EXCEEDS_PAID');
        }

        const { rows: [rf] } = await db.query<{ id: string }>(
          `INSERT INTO refunds (restaurant_id, order_id, payment_id, amount_poisha, refund_type, reason, status, requested_by_user_id, idempotency_key)
           VALUES ($1, $2, $3, $4, $5, $6, 'requested', $7, $8) RETURNING *`,
          [ctx.restaurantId, body.orderId, pay.id, body.amountPoisha, body.refundType, body.reason.trim(), ctx.userId, body.idempotencyKey]
        );

        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'refund.requested',
          entityType: 'refund',
          entityId: rf.id,
          reason: body.reason,
          afterData: { amountPoisha: body.amountPoisha, refundType: body.refundType },
        });
        return { deduplicated: false, refund: rf };
      });
      return NextResponse.json({ ok: true, ...res }, { status: 201 });
    }

    if (body.action === 'approve_refund') {
      const ctx = await requireTenantAuth(['payments.refund_approve']);
      await withTenantContext(ctx.restaurantId, async (db) => {
        const { rows: rfRows } = await db.query<{
          id: string;
          order_id: string;
          payment_id: string;
          amount_poisha: string;
          status: string;
          reason: string;
        }>(
          `SELECT id, order_id, payment_id, amount_poisha, status, reason FROM refunds
           WHERE restaurant_id = $1 AND id = $2 FOR UPDATE`,
          [ctx.restaurantId, body.refundId]
        );
        if (rfRows.length === 0) throw new DomainError('Refund request not found', 404, 'NOT_FOUND');
        const rf = rfRows[0];
        if (rf.status !== 'requested') throw new DomainError('Refund already processed', 409, 'ALREADY_PROCESSED');

        if (body.decision === 'reject') {
          await db.query(
            `UPDATE refunds SET status = 'rejected', approved_by_user_id = $1, processed_at = NOW() WHERE restaurant_id = $2 AND id = $3`,
            [ctx.userId, ctx.restaurantId, rf.id]
          );
          await writeAuditLog(db, {
            restaurantId: ctx.restaurantId,
            actorUserId: ctx.userId,
            actorRole: ctx.roleCode,
            action: 'refund.rejected',
            entityType: 'refund',
            entityId: rf.id,
            reason: rf.reason,
          });
          return;
        }

        const { rows: [pay] } = await db.query<{
          amount_poisha: string;
          refunded_amount_poisha: string;
          method: string;
        }>(`SELECT amount_poisha, refunded_amount_poisha, method FROM payments WHERE restaurant_id = $1 AND id = $2 FOR UPDATE`, [
          ctx.restaurantId,
          rf.payment_id,
        ]);

        const rfAmount = Number(rf.amount_poisha);
        const newRefundedTotal = Number(pay.refunded_amount_poisha) + rfAmount;
        if (newRefundedTotal > Number(pay.amount_poisha)) {
          throw new DomainError('Refund total exceeds original payment', 409, 'REFUND_EXCEEDS_PAID');
        }
        const nextPayStatus = newRefundedTotal === Number(pay.amount_poisha) ? 'refunded' : 'partially_refunded';

        await db.query(
          `UPDATE payments SET refunded_amount_poisha = $1, status = $2, updated_at = NOW() WHERE restaurant_id = $3 AND id = $4`,
          [newRefundedTotal, nextPayStatus, ctx.restaurantId, rf.payment_id]
        );
        await db.query(
          `UPDATE orders SET payment_status = $1, updated_at = NOW() WHERE restaurant_id = $2 AND id = $3`,
          [nextPayStatus, ctx.restaurantId, rf.order_id]
        );
        await db.query(
          `UPDATE refunds SET status = 'succeeded', approved_by_user_id = $1, processed_at = NOW() WHERE restaurant_id = $2 AND id = $3`,
          [ctx.userId, ctx.restaurantId, rf.id]
        );

        try {
          await reverseLoyaltyPointsForRefund(db, {
            restaurantId: ctx.restaurantId,
            orderId: rf.order_id,
            refundId: rf.id,
            refundAmountPoisha: rfAmount,
            orderTotalPoisha: Number(pay.amount_poisha),
          });
        } catch (loyErr) {
          console.error('[Loyalty Reverse Error]', loyErr instanceof Error ? loyErr.message : 'reverse');
        }

        const { rows: [rest] } = await db.query<{ timezone: string }>(`SELECT timezone FROM restaurants WHERE id = $1`, [ctx.restaurantId]);
        const bDate = getBusinessDate(rest.timezone, 4);

        await db.query(
          `INSERT INTO payment_ledger_entries (restaurant_id, order_id, payment_id, refund_id, entry_type, amount_poisha, method, actor_user_id, notes, business_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            ctx.restaurantId,
            rf.order_id,
            rf.payment_id,
            rf.id,
            pay.method === 'online' ? 'refund_online' : 'refund_cash',
            -rfAmount,
            pay.method,
            ctx.userId,
            rf.reason,
            bDate,
          ]
        );

        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'refund.succeeded',
          entityType: 'refund',
          entityId: rf.id,
          reason: rf.reason,
          afterData: { refundAmountPoisha: rfAmount, paymentStatus: nextPayStatus },
        });
      });
      return NextResponse.json({ ok: true });
    }

    // daily_closing
    const ctx = await requireTenantAuth(['closing.manage']);
    const closingResult = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: [rest] } = await db.query<{ timezone: string }>(`SELECT timezone FROM restaurants WHERE id = $1`, [ctx.restaurantId]);
      const bDate = getBusinessDate(rest.timezone, 4);

      const { rows: existing } = await db.query(
        `SELECT id FROM daily_closings WHERE restaurant_id = $1 AND business_date = $2`,
        [ctx.restaurantId, bDate]
      );
      if (existing.length > 0) {
        throw new DomainError(`Business day ${bDate} is already closed and locked.`, 409, 'ALREADY_CLOSED');
      }

      const { rows: [agg] } = await db.query<{
        cash_in: string;
        cash_out: string;
        online_in: string;
        refunds: string;
        gross: string;
      }>(
        `SELECT
           COALESCE(SUM(CASE WHEN entry_type = 'sale_cash' THEN amount_poisha ELSE 0 END), 0)::text AS cash_in,
           COALESCE(SUM(CASE WHEN entry_type = 'refund_cash' THEN ABS(amount_poisha) ELSE 0 END), 0)::text AS cash_out,
           COALESCE(SUM(CASE WHEN entry_type = 'sale_online' THEN amount_poisha ELSE 0 END), 0)::text AS online_in,
           COALESCE(SUM(CASE WHEN entry_type IN ('refund_cash', 'refund_online') THEN ABS(amount_poisha) ELSE 0 END), 0)::text AS refunds,
           COALESCE(SUM(CASE WHEN entry_type IN ('sale_cash', 'sale_online') THEN amount_poisha ELSE 0 END), 0)::text AS gross
         FROM payment_ledger_entries WHERE restaurant_id = $1 AND business_date = $2`,
        [ctx.restaurantId, bDate]
      );

      const expectedCash = body.openingCashPoisha + Number(agg.cash_in) - Number(agg.cash_out);
      const variance = body.countedCashPoisha - expectedCash;
      if (variance !== 0 && !body.varianceReason?.trim()) {
        throw new DomainError('Variance reason is required when counted cash differs from expected cash', 400, 'VARIANCE_REASON_REQUIRED');
      }
      const grossSales = Number(agg.gross);
      const refundsTotal = Number(agg.refunds);
      const netSales = grossSales - refundsTotal;

      const { rows: [closing] } = await db.query(
        `INSERT INTO daily_closings (
           restaurant_id, business_date, opening_cash_poisha, expected_cash_poisha, counted_cash_poisha,
           variance_poisha, variance_reason, gross_sales_poisha, net_sales_poisha, online_sales_poisha,
           refunds_poisha, closed_by_user_id, is_locked
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, TRUE) RETURNING *`,
        [
          ctx.restaurantId,
          bDate,
          body.openingCashPoisha,
          expectedCash,
          body.countedCashPoisha,
          variance,
          body.varianceReason ?? null,
          grossSales,
          netSales,
          Number(agg.online_in),
          refundsTotal,
          ctx.userId,
        ]
      );

      await writeAuditLog(db, {
        restaurantId: ctx.restaurantId,
        actorUserId: ctx.userId,
        actorRole: ctx.roleCode,
        action: 'closing.locked',
        entityType: 'daily_closing',
        entityId: bDate,
        reason: body.varianceReason ?? 'Daily cash drawer closed',
        afterData: { expectedCash, countedCash: body.countedCashPoisha, variance },
      });

      return closing;
    });

    return NextResponse.json({ ok: true, closing: closingResult }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
