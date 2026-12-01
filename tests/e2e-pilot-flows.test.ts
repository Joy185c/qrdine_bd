import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withPlatformContext, withTenantContext } from '@/lib/db';
import { placeOrderInTenant, transitionOrderStatus } from '@/lib/orders/engine';
import {
  recordFailedOrCancelledOnlinePayment,
  verifyAndConfirmOnlinePayment,
} from '@/lib/payments/adapter';
import { sendTransactionalEmail } from '@/lib/email/mailer';
import { sanitizeImageUrl } from '@/lib/security';
import crypto from 'crypto';

describe('Phase 3 E2E Pilot Flows: Orders, KDS, Payments, Stock, Busy Mode & Email', () => {
  let restaurantId = '';
  let tableId = '';
  let menuItemId = '';
  let cashierId = '';
  let customerId = '';

  beforeAll(async () => {
    await ensureBootstrapped();
    const { rows: rests } = await rawQuery<{ id: string }>(
      `SELECT id FROM restaurants WHERE slug = 'demo-bistro' LIMIT 1`
    );
    restaurantId = rests[0].id;

    await withTenantContext(restaurantId, async (db) => {
      const { rows: tables } = await db.query<{ id: string }>(
        `SELECT id FROM restaurant_tables WHERE restaurant_id = $1 LIMIT 1`,
        [restaurantId]
      );
      tableId = tables[0].id;

      const { rows: items } = await db.query<{ id: string }>(
        `SELECT id FROM menu_items WHERE restaurant_id = $1 AND availability_status = 'in_stock' AND is_published = TRUE LIMIT 1`,
        [restaurantId]
      );
      menuItemId = items[0].id;

      const { rows: staff } = await db.query<{ user_id: string }>(
        `SELECT user_id FROM restaurant_memberships WHERE restaurant_id = $1 AND role_code = 'cashier' AND status = 'active' LIMIT 1`,
        [restaurantId]
      );
      cashierId = staff[0].user_id;
    });

    const { rows: cust } = await rawQuery<{ id: string }>(
      `SELECT id FROM users WHERE email = 'customer@qrdine.app' LIMIT 1`
    );
    customerId = cust[0].id;
  });

  it('completes full customer -> KDS -> ready notification -> collected -> completed lifecycle and generates distinct sequential tokens', async () => {
    const o1 = await placeOrderInTenant({
      restaurantId,
      tableId,
      customerUserId: customerId,
      orderSource: 'table_qr',
      paymentMethod: 'cash',
      idempotencyKey: `e2e-life-1-${crypto.randomUUID()}`,
      items: [{ menuItemId, quantity: 1 }],
    });

    const o2 = await placeOrderInTenant({
      restaurantId,
      tableId,
      orderSource: 'table_qr',
      paymentMethod: 'cash',
      idempotencyKey: `e2e-life-2-${crypto.randomUUID()}`,
      items: [{ menuItemId, quantity: 1 }],
    });

    expect(o1.tokenNumber).not.toBe(o2.tokenNumber);

    await withTenantContext(restaurantId, async (db) => {
      await transitionOrderStatus(db, {
        restaurantId,
        orderId: o1.orderId,
        nextStatus: 'accepted',
        actorUserId: cashierId,
        actorRole: 'cashier',
      });
      await transitionOrderStatus(db, {
        restaurantId,
        orderId: o1.orderId,
        nextStatus: 'preparing',
        actorUserId: cashierId,
        actorRole: 'kitchen',
      });
      await transitionOrderStatus(db, {
        restaurantId,
        orderId: o1.orderId,
        nextStatus: 'ready',
        actorUserId: cashierId,
        actorRole: 'kitchen',
      });

      const { rows: notifs } = await db.query<{ event_type: string }>(
        `SELECT event_type FROM notifications WHERE restaurant_id = $1 AND order_id = $2`,
        [restaurantId, o1.orderId]
      );
      expect(notifs.some((n) => n.event_type === 'Orderready')).toBe(true);

      await transitionOrderStatus(db, {
        restaurantId,
        orderId: o1.orderId,
        nextStatus: 'collected',
        actorUserId: cashierId,
        actorRole: 'waiter',
      });
      await transitionOrderStatus(db, {
        restaurantId,
        orderId: o1.orderId,
        nextStatus: 'completed',
        actorUserId: cashierId,
        actorRole: 'cashier',
      });
    });
  });

  it('adds busy_extra_prep_minutes to ETA when restaurant is in busy mode', async () => {
    await withTenantContext(restaurantId, async (db) => {
      await db.query(
        `UPDATE restaurants SET operational_status = 'busy', busy_extra_prep_minutes = 18 WHERE id = $1`,
        [restaurantId]
      );
    });

    try {
      const busyOrder = await placeOrderInTenant({
        restaurantId,
        orderSource: 'counter_qr',
        paymentMethod: 'cash',
        idempotencyKey: `busy-${crypto.randomUUID()}`,
        items: [{ menuItemId, quantity: 1 }],
      });
      expect(busyOrder.estimatedPrepMinutes).toBeGreaterThanOrEqual(18);
    } finally {
      await withTenantContext(restaurantId, async (db) => {
        await db.query(
          `UPDATE restaurants SET operational_status = 'open', busy_extra_prep_minutes = 0 WHERE id = $1`,
          [restaurantId]
        );
      });
    }
  });

  it('rejects sold-out items cleanly', async () => {
    await withTenantContext(restaurantId, async (db) => {
      await db.query(`UPDATE menu_items SET availability_status = 'sold_out' WHERE id = $1`, [menuItemId]);
    });

    try {
      await expect(
        placeOrderInTenant({
          restaurantId,
          orderSource: 'table_qr',
          paymentMethod: 'cash',
          idempotencyKey: `soldout-${crypto.randomUUID()}`,
          items: [{ menuItemId, quantity: 1 }],
        })
      ).rejects.toThrow(/unavailable items/i);
    } finally {
      await withTenantContext(restaurantId, async (db) => {
        await db.query(`UPDATE menu_items SET availability_status = 'in_stock' WHERE id = $1`, [menuItemId]);
      });
    }
  });

  it('records failed/cancelled online payments and never downgrades paid orders', async () => {
    const order = await placeOrderInTenant({
      restaurantId,
      orderSource: 'counter_qr',
      paymentMethod: 'online',
      idempotencyKey: `fail-online-${crypto.randomUUID()}`,
      items: [{ menuItemId, quantity: 1 }],
    });

    const tranId = `FAILTRAN-${crypto.randomBytes(4).toString('hex')}`;
    await withTenantContext(restaurantId, async (db) => {
      const { rows: [p] } = await db.query<{ id: string }>(
        `SELECT id FROM payments WHERE restaurant_id = $1 AND order_id = $2`,
        [restaurantId, order.orderId]
      );
      await db.query(
        `INSERT INTO payment_transactions (restaurant_id, payment_id, gateway_name, gateway_tran_id, amount_poisha, status)
         VALUES ($1, $2, 'sslcommerz', $3, $4, 'initiated')`,
        [restaurantId, p.id, tranId, order.totalPoisha]
      );
    });

    const failRes = await recordFailedOrCancelledOnlinePayment({
      restaurantId,
      tranId,
      outcome: 'failed',
      externalEventId: `${tranId}:FAILED`,
      rawPayload: { tran_id: tranId, status: 'FAILED' },
      reason: 'Customer card declined',
    });
    expect(failRes.status).toBe('failed');

    // Now simulate late VALID confirmation for a separate paid tx, then verify failed callback cannot downgrade it
    const paidOrder = await placeOrderInTenant({
      restaurantId,
      orderSource: 'counter_qr',
      paymentMethod: 'online',
      idempotencyKey: `paid-nodegrade-${crypto.randomUUID()}`,
      items: [{ menuItemId, quantity: 1 }],
    });
    const paidTran = `PAIDTRAN-${crypto.randomBytes(4).toString('hex')}`;
    await withTenantContext(restaurantId, async (db) => {
      const { rows: [p] } = await db.query<{ id: string }>(
        `SELECT id FROM payments WHERE restaurant_id = $1 AND order_id = $2`,
        [restaurantId, paidOrder.orderId]
      );
      await db.query(
        `INSERT INTO payment_transactions (restaurant_id, payment_id, gateway_name, gateway_tran_id, amount_poisha, status)
         VALUES ($1, $2, 'sslcommerz', $3, $4, 'initiated')`,
        [restaurantId, p.id, paidTran, paidOrder.totalPoisha]
      );
    });

    await verifyAndConfirmOnlinePayment({
      restaurantId,
      tranId: paidTran,
      valId: 'VAL-PROTECT',
      amountPoisha: paidOrder.totalPoisha,
      currency: 'BDT',
      externalEventId: `${paidTran}:VAL-PROTECT`,
      rawPayload: { tran_id: paidTran },
      signatureValid: true,
    });

    const lateFail = await recordFailedOrCancelledOnlinePayment({
      restaurantId,
      tranId: paidTran,
      outcome: 'cancelled',
      externalEventId: `${paidTran}:LATE-CANCEL`,
      rawPayload: { tran_id: paidTran, status: 'CANCELLED' },
      reason: 'Late cancel webhook',
    });
    expect(lateFail.status).toBe('paid');
    expect((lateFail as { alreadyPaid?: boolean }).alreadyPaid).toBe(true);
  });

  it('logs transactional email attempts safely without crashing workflow', async () => {
    const res = await sendTransactionalEmail({
      restaurantId,
      to: 'pilot-owner@example.com',
      subject: 'Pilot verification test',
      html: '<p>Test</p>',
      text: 'Test',
      templateCode: 'pilot_test',
    });
    expect(['resend', 'smtp', 'dev_log', 'unconfigured']).toContain(res.provider);

    await withPlatformContext(async (db) => {
      const { rows } = await db.query<{ template_code: string; status: string }>(
        `SELECT template_code, status FROM email_delivery_logs
         WHERE recipient_email = 'pilot-owner@example.com' AND template_code = 'pilot_test'
         ORDER BY created_at DESC LIMIT 1`
      );
      expect(rows.length).toBe(1);
      expect(['sent', 'failed', 'skipped']).toContain(rows[0].status);
    });
  });

  it('assigns unique sequential tokens across concurrent simultaneous orders and validates uploaded image URLs', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        placeOrderInTenant({
          restaurantId,
          tableId,
          orderSource: 'table_qr',
          paymentMethod: 'cash',
          idempotencyKey: `concurrent-${idx}-${crypto.randomUUID()}`,
          items: [{ menuItemId, quantity: 1 }],
        })
      )
    );

    const uniqueTokens = new Set(results.map((r) => r.tokenNumber));
    expect(uniqueTokens.size).toBe(5);
    expect(sanitizeImageUrl(`/api/uploads/${restaurantId}/test-photo.webp`)).toBe(
      `/api/uploads/${restaurantId}/test-photo.webp`
    );
  });
});
