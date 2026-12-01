import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withPlatformContext, withTenantContext } from '@/lib/db';
import { placeOrderInTenant } from '@/lib/orders/engine';
import { verifyCashPaymentByStaff } from '@/lib/payments/adapter';
import crypto from 'crypto';

describe('Phase 5: Billing, Payments, Refunds, Invoices & Reconciliation', () => {
  let dhakaId = '';
  let dhakaItemId = '';
  let cashierId = '';
  let superAdminId = '';

  beforeAll(async () => {
    await ensureBootstrapped();
    const { rows: rests } = await rawQuery<{ id: string }>(
      `SELECT id FROM restaurants WHERE slug = 'demo-bistro' LIMIT 1`
    );
    dhakaId = rests[0].id;

    await withTenantContext(dhakaId, async (db) => {
      const { rows: items } = await db.query<{ id: string }>(
        `SELECT id FROM menu_items WHERE restaurant_id = $1 AND availability_status = 'in_stock' AND is_published = TRUE LIMIT 1`,
        [dhakaId]
      );
      dhakaItemId = items[0].id;
      const { rows: staff } = await db.query<{ user_id: string }>(
        `SELECT user_id FROM restaurant_memberships WHERE restaurant_id = $1 AND role_code = 'cashier' AND status = 'active' LIMIT 1`,
        [dhakaId]
      );
      cashierId = staff[0].user_id;
    });

    const { rows: sa } = await rawQuery<{ id: string }>(
      `SELECT id FROM users WHERE is_super_admin = TRUE LIMIT 1`
    );
    superAdminId = sa[0].id;
  });

  it('enforces RLS on reconciliation_runs (only Super Admin can access)', async () => {
    await withTenantContext(dhakaId, async (db) => {
      const { rows } = await db.query(`SELECT id FROM reconciliation_runs`);
      expect(rows.length).toBe(0);
      await expect(
        db.query(`INSERT INTO reconciliation_runs (total_checked, discrepancy_count) VALUES (1, 0)`)
      ).rejects.toThrow();
    });
  });

  it('processes partial & full refunds with exact integer arithmetic and idempotency', async () => {
    const order = await placeOrderInTenant({
      restaurantId: dhakaId,
      orderSource: 'staff_pos',
      paymentMethod: 'cash',
      idempotencyKey: `fin-rf-${crypto.randomUUID()}`,
      createdByUserId: cashierId,
      items: [{ menuItemId: dhakaItemId, quantity: 2 }],
    });

    const paid = await verifyCashPaymentByStaff({
      restaurantId: dhakaId,
      orderId: order.orderId,
      staffUserId: cashierId,
      staffRole: 'cashier',
      receivedAmountPoisha: order.totalPoisha,
    });

    const half = Math.floor(order.totalPoisha / 2);
    const remainder = order.totalPoisha - half;

    await withPlatformContext(async (db) => {
      // Partial refund
      await db.query(
        `INSERT INTO refunds (restaurant_id, order_id, payment_id, amount_poisha, refund_type, reason, status, requested_by_user_id, approved_by_user_id, idempotency_key, processed_at)
         VALUES ($1, $2, $3, $4, 'partial', 'Partial refund test', 'succeeded', $5, $5, $6, NOW())`,
        [dhakaId, order.orderId, paid.paymentId, half, superAdminId, `rf-half-${order.orderId}`]
      );
      await db.query(
        `UPDATE payments SET refunded_amount_poisha = $1, status = 'partially_refunded' WHERE id = $2`,
        [half, paid.paymentId]
      );
    });

    // Duplicate idempotency key rejected in its own transaction
    await expect(
      withPlatformContext(async (db) => {
        await db.query(
          `INSERT INTO refunds (restaurant_id, order_id, payment_id, amount_poisha, refund_type, reason, status, requested_by_user_id, idempotency_key)
           VALUES ($1, $2, $3, $4, 'partial', 'Dup', 'succeeded', $5, $6)`,
          [dhakaId, order.orderId, paid.paymentId, half, superAdminId, `rf-half-${order.orderId}`]
        );
      })
    ).rejects.toThrow();

    await withPlatformContext(async (db) => {
      // Remaining partial refund completes full refund
      await db.query(
        `INSERT INTO refunds (restaurant_id, order_id, payment_id, amount_poisha, refund_type, reason, status, requested_by_user_id, approved_by_user_id, idempotency_key, processed_at)
         VALUES ($1, $2, $3, $4, 'partial', 'Remainder refund', 'succeeded', $5, $5, $6, NOW())`,
        [dhakaId, order.orderId, paid.paymentId, remainder, superAdminId, `rf-rem-${order.orderId}`]
      );
      await db.query(
        `UPDATE payments SET refunded_amount_poisha = $1, status = 'refunded' WHERE id = $2`,
        [half + remainder, paid.paymentId]
      );

      const { rows: [p] } = await db.query<{ refunded_amount_poisha: string; amount_poisha: string; status: string }>(
        `SELECT refunded_amount_poisha, amount_poisha, status FROM payments WHERE id = $1`,
        [paid.paymentId]
      );
      expect(Number(p.refunded_amount_poisha)).toBe(Number(p.amount_poisha));
      expect(p.status).toBe('refunded');
    });
  });

  it('creates invoices with line items, marks paid, and records reconciliation runs', async () => {
    await withPlatformContext(async (db) => {
      const { rows: [sub] } = await db.query<{ id: string }>(
        `SELECT id FROM subscriptions WHERE restaurant_id = $1 LIMIT 1`,
        [dhakaId]
      );
      const invNum = `INV-TEST-${Date.now()}`;
      const { rows: [inv] } = await db.query<{ id: string; total_poisha: string; status: string }>(
        `INSERT INTO invoices (
           restaurant_id, subscription_id, invoice_number, amount_poisha, discount_poisha, total_poisha,
           status, due_date, line_items, notes
         ) VALUES ($1, $2, $3, 350000, 50000, 300000, 'open', NOW() + INTERVAL '7 days', $4::jsonb, 'Phase 5 test invoice')
         RETURNING id, total_poisha, status`,
        [dhakaId, sub.id, invNum, JSON.stringify([{ label: 'Growth Plan', amountPoisha: 350000 }])]
      );
      expect(Number(inv.total_poisha)).toBe(300000);
      expect(inv.status).toBe('open');

      await db.query(
        `UPDATE invoices SET status = 'paid', paid_at = NOW(), gateway_reference = 'SSL-TEST' WHERE id = $1`,
        [inv.id]
      );

      const { rows: [run] } = await db.query<{ id: string }>(
        `INSERT INTO reconciliation_runs (run_by_user_id, total_checked, discrepancy_count, summary)
         VALUES ($1, 10, 0, '{"ok":true}'::jsonb) RETURNING id`,
        [superAdminId]
      );
      expect(run.id).toBeTruthy();

      await db.query(`DELETE FROM invoices WHERE id = $1`, [inv.id]);
      await db.query(`DELETE FROM reconciliation_runs WHERE id = $1`, [run.id]);
    });
  });
});
