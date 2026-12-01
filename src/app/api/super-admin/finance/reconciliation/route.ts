import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext, DbExecutor } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';
import { env } from '@/lib/env';

async function scanDiscrepancies(db: DbExecutor) {
  const { rows: [tot] } = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM payments`);

  // 1. Flagged payments
  const { rows: flaggedPayments } = await db.query(
    `SELECT p.id, p.restaurant_id, p.order_id, p.amount_poisha, p.method, p.status, p.reconciliation_note,
            r.name AS restaurant_name, o.token_number
     FROM payments p
     JOIN restaurants r ON r.id = p.restaurant_id
     JOIN orders o ON o.id = p.order_id
     WHERE p.needs_reconciliation = TRUE
     ORDER BY p.updated_at DESC LIMIT 30`
  );

  // 2. Paid payments where order.payment_status != 'paid'
  const { rows: orderStatusMismatches } = await db.query(
    `SELECT p.id AS payment_id, p.order_id, p.status AS payment_status, o.payment_status AS order_payment_status,
            o.token_number, r.name AS restaurant_name
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN restaurants r ON r.id = p.restaurant_id
     WHERE p.status = 'paid' AND o.payment_status != 'paid'
     LIMIT 30`
  );

  // 3. Paid payments missing ledger sale entry
  const { rows: missingLedger } = await db.query(
    `SELECT p.id AS payment_id, p.order_id, p.amount_poisha, p.method, o.token_number, r.name AS restaurant_name
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN restaurants r ON r.id = p.restaurant_id
     WHERE p.status IN ('paid','partially_refunded','refunded')
       AND NOT EXISTS (
         SELECT 1 FROM payment_ledger_entries ple
         WHERE ple.payment_id = p.id AND ple.entry_type IN ('sale_cash','sale_online')
       )
     LIMIT 30`
  );

  // 4. Refunded amount mismatch vs succeeded refunds
  const { rows: refundMismatches } = await db.query(
    `SELECT p.id AS payment_id, p.refunded_amount_poisha, o.token_number, r.name AS restaurant_name,
            COALESCE((SELECT SUM(rf.amount_poisha) FROM refunds rf WHERE rf.payment_id = p.id AND rf.status = 'succeeded'), 0)::bigint AS ledger_refunded_poisha
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN restaurants r ON r.id = p.restaurant_id
     WHERE p.refunded_amount_poisha != COALESCE((SELECT SUM(rf.amount_poisha) FROM refunds rf WHERE rf.payment_id = p.id AND rf.status = 'succeeded'), 0)
     LIMIT 30`
  );

  const discrepancyCount =
    flaggedPayments.length + orderStatusMismatches.length + missingLedger.length + refundMismatches.length;

  return {
    totalChecked: Number(tot?.cnt ?? 0),
    discrepancyCount,
    flaggedPayments,
    orderStatusMismatches,
    missingLedger,
    refundMismatches,
  };
}

export async function GET() {
  try {
    await requireSuperAdmin();

    const data = await withPlatformContext(async (db) => {
      const scan = await scanDiscrepancies(db);

      const { rows: webhookStats } = await db.query<{
        processing_status: string;
        cnt: string;
      }>(
        `SELECT processing_status, COUNT(*)::text AS cnt
         FROM payment_webhook_events
         GROUP BY processing_status`
      );

      const { rows: recentWebhooks } = await db.query(
        `SELECT pwe.id, pwe.provider, pwe.external_event_id, pwe.signature_valid, pwe.processing_status,
                pwe.error_message, pwe.processed_at, pwe.created_at, r.name AS restaurant_name
         FROM payment_webhook_events pwe
         LEFT JOIN restaurants r ON r.id = pwe.restaurant_id
         ORDER BY pwe.created_at DESC
         LIMIT 30`
      );

      const { rows: runs } = await db.query(
        `SELECT rr.*, u.email AS run_by_email
         FROM reconciliation_runs rr
         LEFT JOIN users u ON u.id = rr.run_by_user_id
         ORDER BY rr.created_at DESC
         LIMIT 15`
      );

      return {
        gateway: {
          provider: 'sslcommerz',
          mode: env.sslcommerz.sandbox ? 'sandbox' : 'live',
          credentialsConfigured: Boolean(env.sslcommerz.storeId && env.sslcommerz.storePassword),
          webhookEndpoint: '/api/payments/sslcommerz/webhook',
          callbackEndpoint: '/api/payments/sslcommerz/callback',
          webhookStats,
        },
        scan,
        recentWebhooks,
        runs,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const ReconActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('run_reconciliation'),
  }),
  z.object({
    action: z.literal('resolve_payment'),
    paymentId: z.string().uuid(),
    resolutionNote: z.string().min(3).max(300),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = ReconActionSchema.parse(await req.json());

    const res = await withPlatformContext(async (db) => {
      if (body.action === 'run_reconciliation') {
        const scan = await scanDiscrepancies(db);
        const summary = {
          flaggedCount: scan.flaggedPayments.length,
          orderMismatchCount: scan.orderStatusMismatches.length,
          missingLedgerCount: scan.missingLedger.length,
          refundMismatchCount: scan.refundMismatches.length,
        };
        const { rows: [run] } = await db.query<{ id: string }>(
          `INSERT INTO reconciliation_runs (run_by_user_id, total_checked, discrepancy_count, summary)
           VALUES ($1, $2, $3, $4::jsonb) RETURNING id`,
          [ctx.userId, scan.totalChecked, scan.discrepancyCount, JSON.stringify(summary)]
        );
        await writeAuditLog(db, {
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.reconciliation_run',
          entityType: 'reconciliation_run',
          entityId: run.id,
          afterData: summary,
        });
        return { ok: true, runId: run.id, ...scan };
      }

      const { rows } = await db.query<{ id: string; restaurant_id: string }>(
        `SELECT id, restaurant_id FROM payments WHERE id = $1 FOR UPDATE`,
        [body.paymentId]
      );
      if (rows.length === 0) throw new DomainError('Payment not found', 404, 'PAYMENT_NOT_FOUND');

      await db.query(
        `UPDATE payments SET
           needs_reconciliation = FALSE,
           reconciled_at = NOW(),
           reconciled_by = $1,
           reconciliation_note = $2,
           updated_at = NOW()
         WHERE id = $3`,
        [ctx.userId, body.resolutionNote.trim(), body.paymentId]
      );

      await writeAuditLog(db, {
        restaurantId: rows[0].restaurant_id,
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'super_admin.payment_reconciled',
        entityType: 'payment',
        entityId: body.paymentId,
        reason: body.resolutionNote.trim(),
      });

      return { ok: true };
    });

    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
