import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';
import { getBusinessDate } from '@/lib/utils';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const status = (req.nextUrl.searchParams.get('status') ?? '').trim();
    const method = (req.nextUrl.searchParams.get('method') ?? '').trim();
    const search = (req.nextUrl.searchParams.get('search') ?? '').trim().toLowerCase();
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 50) || 50));
    const offset = (page - 1) * limit;

    const data = await withPlatformContext(async (db) => {
      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM payments p
         JOIN restaurants r ON r.id = p.restaurant_id
         JOIN orders o ON o.id = p.order_id
         WHERE ($1 = '' OR p.status = $1)
           AND ($2 = '' OR p.method = $2)
           AND ($3 = '' OR LOWER(r.name) LIKE '%' || $3 || '%' OR LOWER(o.token_number) LIKE '%' || $3 || '%' OR LOWER(COALESCE(p.failure_reason,'')) LIKE '%' || $3 || '%')`,
        [status, method, search]
      );

      const { rows: transactions } = await db.query(
        `SELECT p.id, p.restaurant_id, p.order_id, p.amount_poisha, p.currency, p.method, p.provider,
                p.status, p.refunded_amount_poisha, p.needs_reconciliation, p.reconciliation_note,
                p.retry_count, p.last_retry_at, p.failure_reason, p.paid_at, p.created_at,
                r.name AS restaurant_name, r.slug AS restaurant_slug,
                o.token_number, o.status AS order_status, o.customer_name,
                pt.gateway_tran_id, pt.gateway_val_id
         FROM payments p
         JOIN restaurants r ON r.id = p.restaurant_id
         JOIN orders o ON o.id = p.order_id
         LEFT JOIN LATERAL (
           SELECT gateway_tran_id, gateway_val_id
           FROM payment_transactions t
           WHERE t.payment_id = p.id
           ORDER BY t.created_at DESC LIMIT 1
         ) pt ON TRUE
         WHERE ($1 = '' OR p.status = $1)
           AND ($2 = '' OR p.method = $2)
           AND ($3 = '' OR LOWER(r.name) LIKE '%' || $3 || '%' OR LOWER(o.token_number) LIKE '%' || $3 || '%' OR LOWER(COALESCE(p.failure_reason,'')) LIKE '%' || $3 || '%')
         ORDER BY p.created_at DESC
         LIMIT $4 OFFSET $5`,
        [status, method, search, limit, offset]
      );

      const { rows: refunds } = await db.query(
        `SELECT rf.*, r.name AS restaurant_name, o.token_number,
                u1.email AS requested_by_email, u2.email AS approved_by_email
         FROM refunds rf
         JOIN restaurants r ON r.id = rf.restaurant_id
         JOIN orders o ON o.id = rf.order_id
         LEFT JOIN users u1 ON u1.id = rf.requested_by_user_id
         LEFT JOIN users u2 ON u2.id = rf.approved_by_user_id
         ORDER BY rf.created_at DESC
         LIMIT 50`
      );

      const total = Number(cnt?.total ?? 0);
      return {
        transactions,
        refunds,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchFinanceTxSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('record_retry'),
    paymentId: z.string().uuid(),
    reason: z.string().min(3).max(300).default('Retry logged by Super Admin'),
  }),
  z.object({
    action: z.literal('issue_refund'),
    paymentId: z.string().uuid(),
    amountPoisha: z.number().int().min(1),
    refundType: z.enum(['full', 'partial', 'void']).default('partial'),
    reason: z.string().min(3).max(300),
    idempotencyKey: z.string().min(8).max(128),
  }),
  z.object({
    action: z.literal('decide_refund'),
    refundId: z.string().uuid(),
    decision: z.enum(['approve', 'reject']),
  }),
]);

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = PatchFinanceTxSchema.parse(await req.json());

    const result = await withPlatformContext(async (db) => {
      if (body.action === 'record_retry') {
        const { rows } = await db.query<{ id: string; restaurant_id: string; status: string }>(
          `SELECT id, restaurant_id, status FROM payments WHERE id = $1 FOR UPDATE`,
          [body.paymentId]
        );
        if (rows.length === 0) throw new DomainError('Payment not found', 404, 'PAYMENT_NOT_FOUND');
        if (!['failed', 'pending', 'initiated'].includes(rows[0].status)) {
          throw new DomainError('Only failed or pending payments can record retries', 409, 'INVALID_STATUS');
        }
        await db.query(
          `UPDATE payments SET retry_count = retry_count + 1, last_retry_at = NOW(),
             failure_reason = COALESCE(failure_reason, $1), updated_at = NOW()
           WHERE id = $2`,
          [body.reason, body.paymentId]
        );
        await writeAuditLog(db, {
          restaurantId: rows[0].restaurant_id,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.payment_retry_recorded',
          entityType: 'payment',
          entityId: body.paymentId,
          reason: body.reason,
        });
        return { ok: true };
      }

      if (body.action === 'issue_refund') {
        const { rows: payRows } = await db.query<{
          id: string;
          restaurant_id: string;
          order_id: string;
          amount_poisha: string;
          refunded_amount_poisha: string;
          status: string;
          method: string;
        }>(`SELECT id, restaurant_id, order_id, amount_poisha, refunded_amount_poisha, status, method FROM payments WHERE id = $1 FOR UPDATE`, [
          body.paymentId,
        ]);
        if (payRows.length === 0) throw new DomainError('Payment not found', 404, 'PAYMENT_NOT_FOUND');
        const pay = payRows[0];

        const { rows: existingRf } = await db.query(
          `SELECT id, status FROM refunds WHERE restaurant_id = $1 AND idempotency_key = $2 LIMIT 1`,
          [pay.restaurant_id, body.idempotencyKey]
        );
        if (existingRf.length > 0) return { ok: true, deduplicated: true, refund: existingRf[0] };

        if (!['paid', 'partially_refunded'].includes(pay.status)) {
          throw new DomainError('Only paid payments can be refunded', 409, 'NOT_PAID');
        }
        const remaining = Number(pay.amount_poisha) - Number(pay.refunded_amount_poisha);
        if (body.amountPoisha > remaining) {
          throw new DomainError(`Refund exceeds remaining paid balance (${remaining} poisha)`, 400, 'REFUND_EXCEEDS_PAID');
        }

        const newRefunded = Number(pay.refunded_amount_poisha) + body.amountPoisha;
        const nextStatus = newRefunded === Number(pay.amount_poisha) ? 'refunded' : 'partially_refunded';

        const { rows: [rf] } = await db.query<{ id: string }>(
          `INSERT INTO refunds (
             restaurant_id, order_id, payment_id, amount_poisha, refund_type, reason,
             status, requested_by_user_id, approved_by_user_id, idempotency_key, processed_at
           ) VALUES ($1, $2, $3, $4, $5, $6, 'succeeded', $7, $7, $8, NOW()) RETURNING id`,
          [pay.restaurant_id, pay.order_id, pay.id, body.amountPoisha, body.refundType, body.reason.trim(), ctx.userId, body.idempotencyKey]
        );

        await db.query(
          `UPDATE payments SET refunded_amount_poisha = $1, status = $2, updated_at = NOW() WHERE id = $3`,
          [newRefunded, nextStatus, pay.id]
        );
        await db.query(`UPDATE orders SET payment_status = $1, updated_at = NOW() WHERE id = $2`, [
          nextStatus,
          pay.order_id,
        ]);

        const { rows: [rest] } = await db.query<{ timezone: string }>(`SELECT timezone FROM restaurants WHERE id = $1`, [
          pay.restaurant_id,
        ]);
        const bDate = getBusinessDate(rest.timezone, 4);

        await db.query(
          `INSERT INTO payment_ledger_entries (restaurant_id, order_id, payment_id, refund_id, entry_type, amount_poisha, method, actor_user_id, notes, business_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            pay.restaurant_id,
            pay.order_id,
            pay.id,
            rf.id,
            pay.method === 'online' ? 'refund_online' : 'refund_cash',
            -body.amountPoisha,
            pay.method,
            ctx.userId,
            body.reason.trim(),
            bDate,
          ]
        );

        await writeAuditLog(db, {
          restaurantId: pay.restaurant_id,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.refund_processed',
          entityType: 'refund',
          entityId: rf.id,
          reason: body.reason,
          afterData: { paymentId: pay.id, amountPoisha: body.amountPoisha, nextStatus },
        });

        return { ok: true, deduplicated: false, refundId: rf.id, nextStatus };
      }

      // decide_refund
      const { rows: rfRows } = await db.query<{
        id: string;
        restaurant_id: string;
        order_id: string;
        payment_id: string;
        amount_poisha: string;
        status: string;
        reason: string;
      }>(`SELECT id, restaurant_id, order_id, payment_id, amount_poisha, status, reason FROM refunds WHERE id = $1 FOR UPDATE`, [
        body.refundId,
      ]);
      if (rfRows.length === 0) throw new DomainError('Refund not found', 404, 'REFUND_NOT_FOUND');
      const rf = rfRows[0];
      if (rf.status !== 'requested') throw new DomainError('Refund already processed', 409, 'ALREADY_PROCESSED');

      if (body.decision === 'reject') {
        await db.query(
          `UPDATE refunds SET status = 'rejected', approved_by_user_id = $1, processed_at = NOW() WHERE id = $2`,
          [ctx.userId, rf.id]
        );
        await writeAuditLog(db, {
          restaurantId: rf.restaurant_id,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.refund_rejected',
          entityType: 'refund',
          entityId: rf.id,
          reason: rf.reason,
        });
        return { ok: true, status: 'rejected' };
      }

      const { rows: [pay] } = await db.query<{
        amount_poisha: string;
        refunded_amount_poisha: string;
        method: string;
      }>(`SELECT amount_poisha, refunded_amount_poisha, method FROM payments WHERE id = $1 FOR UPDATE`, [rf.payment_id]);

      const rfAmt = Number(rf.amount_poisha);
      const newRefunded = Number(pay.refunded_amount_poisha) + rfAmt;
      if (newRefunded > Number(pay.amount_poisha)) {
        throw new DomainError('Refund exceeds original payment', 409, 'REFUND_EXCEEDS_PAID');
      }
      const nextStatus = newRefunded === Number(pay.amount_poisha) ? 'refunded' : 'partially_refunded';

      await db.query(
        `UPDATE payments SET refunded_amount_poisha = $1, status = $2, updated_at = NOW() WHERE id = $3`,
        [newRefunded, nextStatus, rf.payment_id]
      );
      await db.query(`UPDATE orders SET payment_status = $1, updated_at = NOW() WHERE id = $2`, [nextStatus, rf.order_id]);
      await db.query(
        `UPDATE refunds SET status = 'succeeded', approved_by_user_id = $1, processed_at = NOW() WHERE id = $2`,
        [ctx.userId, rf.id]
      );

      const { rows: [rest] } = await db.query<{ timezone: string }>(`SELECT timezone FROM restaurants WHERE id = $1`, [
        rf.restaurant_id,
      ]);
      const bDate = getBusinessDate(rest.timezone, 4);
      await db.query(
        `INSERT INTO payment_ledger_entries (restaurant_id, order_id, payment_id, refund_id, entry_type, amount_poisha, method, actor_user_id, notes, business_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          rf.restaurant_id,
          rf.order_id,
          rf.payment_id,
          rf.id,
          pay.method === 'online' ? 'refund_online' : 'refund_cash',
          -rfAmt,
          pay.method,
          ctx.userId,
          rf.reason,
          bDate,
        ]
      );

      await writeAuditLog(db, {
        restaurantId: rf.restaurant_id,
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'super_admin.refund_approved',
        entityType: 'refund',
        entityId: rf.id,
        reason: rf.reason,
        afterData: { amountPoisha: rfAmt, nextStatus },
      });

      return { ok: true, status: 'succeeded' };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
