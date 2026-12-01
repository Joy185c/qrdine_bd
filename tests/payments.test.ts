import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withTenantContext } from '@/lib/db';
import { verifyCashPaymentByStaff } from '@/lib/payments/adapter';
import { placeOrderInTenant } from '@/lib/orders/engine';

describe('Payment Reliability & Deduplication', () => {
  let restaurantId = '';
  let menuItemId = '';
  let staffUserId = '';

  beforeAll(async () => {
    await ensureBootstrapped();
    const { rows: rests } = await rawQuery<{ id: string; slug: string }>(
      `SELECT id, slug FROM restaurants WHERE slug = 'demo-bistro' LIMIT 1`
    );
    expect(rests[0]).toBeTruthy();
    restaurantId = rests[0].id;

    await withTenantContext(restaurantId, async (db) => {
      const { rows: items } = await db.query<{ id: string }>(
        `SELECT id FROM menu_items WHERE restaurant_id = $1 AND availability_status = 'in_stock' LIMIT 1`,
        [restaurantId]
      );
      menuItemId = items[0]?.id ?? '';
      const { rows: staff } = await db.query<{ id: string }>(
        `SELECT user_id AS id FROM restaurant_memberships WHERE restaurant_id = $1 AND role_code = 'cashier' AND status = 'active' LIMIT 1`,
        [restaurantId]
      );
      staffUserId = staff[0]?.id ?? '';
    });
    expect(menuItemId).toBeTruthy();
    expect(staffUserId).toBeTruthy();
  });

  it('allows cash payment by staff', async () => {
    const result = await placeOrderInTenant({
      restaurantId,
      orderSource: 'staff_pos',
      paymentMethod: 'cash',
      idempotencyKey: `pay-test-cash-${Date.now()}`,
      createdByUserId: staffUserId,
      items: [{ menuItemId, quantity: 1, addonIds: [] }],
    });

    expect(result.orderId).toBeTruthy();
    expect(result.paymentStatus).toBe('pending');

    const payResult = await verifyCashPaymentByStaff({
      restaurantId,
      orderId: result.orderId,
      staffUserId,
      staffRole: 'cashier',
      receivedAmountPoisha: result.totalPoisha + 100,
    });
    expect(payResult.paymentId).toBeTruthy();
    expect(payResult.orderStatus).toBe('accepted');
    expect(payResult.changeGivenPoisha).toBe(100);
  });

  it('prevents double cash payment on same order', async () => {
    const result = await placeOrderInTenant({
      restaurantId,
      orderSource: 'staff_pos',
      paymentMethod: 'cash',
      idempotencyKey: `pay-test-double-${Date.now()}`,
      createdByUserId: staffUserId,
      items: [{ menuItemId, quantity: 1, addonIds: [] }],
    });

    await verifyCashPaymentByStaff({
      restaurantId,
      orderId: result.orderId,
      staffUserId,
      staffRole: 'cashier',
      receivedAmountPoisha: result.totalPoisha,
    });

    await expect(
      verifyCashPaymentByStaff({
        restaurantId,
        orderId: result.orderId,
        staffUserId,
        staffRole: 'cashier',
        receivedAmountPoisha: result.totalPoisha,
      })
    ).rejects.toThrow(/already verified/i);
  });

  it('deduplicates orders with same idempotency key', async () => {
    const key = `dedup-test-${Date.now()}`;

    const r1 = await placeOrderInTenant({
      restaurantId,
      orderSource: 'table_qr',
      paymentMethod: 'cash',
      idempotencyKey: key,
      items: [{ menuItemId, quantity: 1, addonIds: [] }],
    });

    const r2 = await placeOrderInTenant({
      restaurantId,
      orderSource: 'table_qr',
      paymentMethod: 'cash',
      idempotencyKey: key,
      items: [{ menuItemId, quantity: 1, addonIds: [] }],
    });

    expect(r1.orderId).toBe(r2.orderId);
    expect(r2.deduplicated).toBe(true);
  });

  it('rejects webhook event replay (same external_event_id)', async () => {
    const eventId = `evt-${Date.now()}`;

    await withTenantContext(restaurantId, async (db) => {
      await db.query(
        `INSERT INTO payment_webhook_events (restaurant_id, provider, external_event_id, signature_valid, payload, processing_status)
         VALUES ($1, 'sslcommerz', $2, TRUE, '{}'::jsonb, 'processed')`,
        [restaurantId, eventId]
      );

      await expect(
        db.query(
          `INSERT INTO payment_webhook_events (restaurant_id, provider, external_event_id, signature_valid, payload, processing_status)
           VALUES ($1, 'sslcommerz', $2, TRUE, '{}'::jsonb, 'processed')`,
          [restaurantId, eventId]
        )
      ).rejects.toThrow();
    });
  });
});
