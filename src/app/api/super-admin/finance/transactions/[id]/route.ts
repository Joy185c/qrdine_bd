import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin();
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      throw new DomainError('Invalid payment ID', 400, 'INVALID_ID');
    }

    const data = await withPlatformContext(async (db) => {
      const { rows: payRows } = await db.query(
        `SELECT p.*, r.name AS restaurant_name, r.slug AS restaurant_slug,
                o.token_number, o.status AS order_status, o.order_source, o.customer_name, o.customer_phone,
                o.subtotal_poisha, o.discount_poisha, o.tax_poisha, o.total_poisha
         FROM payments p
         JOIN restaurants r ON r.id = p.restaurant_id
         JOIN orders o ON o.id = p.order_id
         WHERE p.id = $1 LIMIT 1`,
        [id]
      );
      if (payRows.length === 0) throw new DomainError('Payment not found', 404, 'PAYMENT_NOT_FOUND');
      const payment = payRows[0];

      const { rows: gatewayAttempts } = await db.query(
        `SELECT * FROM payment_transactions WHERE payment_id = $1 ORDER BY created_at DESC`,
        [id]
      );
      const { rows: cashVerifications } = await db.query(
        `SELECT cv.*, u.email AS verified_by_email
         FROM cash_verifications cv
         LEFT JOIN users u ON u.id = cv.verified_by_user_id
         WHERE cv.payment_id = $1 ORDER BY cv.verified_at DESC`,
        [id]
      );
      const { rows: refunds } = await db.query(
        `SELECT rf.*, u1.email AS requested_by_email, u2.email AS approved_by_email
         FROM refunds rf
         LEFT JOIN users u1 ON u1.id = rf.requested_by_user_id
         LEFT JOIN users u2 ON u2.id = rf.approved_by_user_id
         WHERE rf.payment_id = $1 ORDER BY rf.created_at DESC`,
        [id]
      );
      const { rows: ledgerEntries } = await db.query(
        `SELECT * FROM payment_ledger_entries WHERE payment_id = $1 ORDER BY created_at ASC`,
        [id]
      );

      const tranIds = gatewayAttempts.map((g) => g.gateway_tran_id as string).filter(Boolean);
      const { rows: webhookEvents } =
        tranIds.length > 0
          ? await db.query(
              `SELECT id, provider, external_event_id, signature_valid, processing_status, error_message, processed_at, created_at
               FROM payment_webhook_events
               WHERE restaurant_id = $1 AND split_part(external_event_id, ':', 1) = ANY($2::text[])
               ORDER BY created_at DESC`,
              [payment.restaurant_id, tranIds]
            )
          : { rows: [] };

      return {
        payment,
        gatewayAttempts,
        cashVerifications,
        refunds,
        ledgerEntries,
        webhookEvents,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
