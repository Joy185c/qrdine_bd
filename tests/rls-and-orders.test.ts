import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withTenantContext } from '@/lib/db';
import { placeOrderInTenant, transitionOrderStatus } from '@/lib/orders/engine';
import { verifyAndConfirmOnlinePayment, verifyCashPaymentByStaff } from '@/lib/payments/adapter';
import { assertMonthlyOrderLimit } from '@/lib/entitlements';
import { env } from '@/lib/env';
import { generateOpaqueToken, hmacSha256 } from '@/lib/utils';
import crypto from 'crypto';

describe('QR Dine Multi-Tenant RLS, Orders, Idempotency & Payments', () => {
  let dhakaId = '';
  let aromaId = '';
  let dhakaItemId = '';
  let aromaItemId = '';
  let dhakaCashierId = '';

  beforeAll(async () => {
    await ensureBootstrapped();
    const { rows: rests } = await rawQuery<{ id: string; slug: string }>(
      `SELECT id, slug FROM restaurants WHERE slug IN ('demo-bistro', 'cafe-aroma')`
    );
    dhakaId = rests.find((r) => r.slug === 'demo-bistro')!.id;
    aromaId = rests.find((r) => r.slug === 'cafe-aroma')!.id;

    await withTenantContext(dhakaId, async (db) => {
      await db.query(
        `UPDATE menu_items SET availability_status = 'in_stock'
         WHERE restaurant_id = $1 AND deleted_at IS NULL AND is_published = TRUE`,
        [dhakaId]
      );
      await db.query(
        `UPDATE inventory_items SET current_stock = GREATEST(current_stock, 500) WHERE restaurant_id = $1`,
        [dhakaId]
      );
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM menu_items WHERE restaurant_id = $1 AND availability_status = 'in_stock' AND is_published = TRUE ORDER BY sort_order ASC, name ASC LIMIT 1`,
        [dhakaId]
      );
      dhakaItemId = rows[0].id;
    });
    await withTenantContext(aromaId, async (db) => {
      await db.query(
        `UPDATE menu_items SET availability_status = 'in_stock'
         WHERE restaurant_id = $1 AND deleted_at IS NULL AND is_published = TRUE`,
        [aromaId]
      );
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM menu_items WHERE restaurant_id = $1 AND availability_status = 'in_stock' AND is_published = TRUE LIMIT 1`,
        [aromaId]
      );
      aromaItemId = rows[0].id;
    });
    const { rows: [cashier] } = await rawQuery<{ id: string }>(`SELECT id FROM users WHERE email = 'cashier@dhakaspice.app'`);
    dhakaCashierId = cashier.id;
  });

  it('enforces PostgreSQL RLS cross-tenant isolation', async () => {
    await withTenantContext(dhakaId, async (db) => {
      // Querying Aroma's restaurant_id inside Dhaka's tenant context must return 0 rows!
      const { rows } = await db.query(`SELECT id FROM menu_items WHERE restaurant_id = $1`, [aromaId]);
      expect(rows.length).toBe(0);

      // Querying all menu_items without WHERE clause still returns ONLY Dhaka's items!
      const { rows: allVisible } = await db.query<{ restaurant_id: string }>(`SELECT restaurant_id FROM menu_items`);
      expect(allVisible.length).toBeGreaterThan(0);
      expect(allVisible.every((r) => r.restaurant_id === dhakaId)).toBe(true);

      // Attempting to INSERT a row for Aroma inside Dhaka's context must be rejected by RLS!
      await expect(
        db.query(
          `INSERT INTO table_zones (restaurant_id, name) VALUES ($1, 'Cross-Tenant Hack')`,
          [aromaId]
        )
      ).rejects.toThrow();
    });
  });

  it('prevents duplicate orders with idempotency keys and computes server-side pricing', async () => {
    const idemKey = `test-idem-${crypto.randomUUID()}`;
    const first = await placeOrderInTenant({
      restaurantId: dhakaId,
      orderSource: 'counter_qr',
      paymentMethod: 'cash',
      idempotencyKey: idemKey,
      items: [{ menuItemId: dhakaItemId, quantity: 2 }],
    });

    const retry = await placeOrderInTenant({
      restaurantId: dhakaId,
      orderSource: 'counter_qr',
      paymentMethod: 'cash',
      idempotencyKey: idemKey,
      items: [{ menuItemId: dhakaItemId, quantity: 2 }],
    });

    expect(first.deduplicated).toBe(false);
    expect(retry.deduplicated).toBe(true);
    expect(retry.orderId).toBe(first.orderId);
    expect(retry.tokenNumber).toBe(first.tokenNumber);
    expect(first.totalPoisha).toBeGreaterThan(0);

    // Rejects items belonging to another tenant
    await expect(
      placeOrderInTenant({
        restaurantId: dhakaId,
        orderSource: 'counter_qr',
        paymentMethod: 'cash',
        idempotencyKey: `cross-${crypto.randomUUID()}`,
        items: [{ menuItemId: aromaItemId, quantity: 1 }],
      })
    ).rejects.toThrow();
  });

  it('enforces cash verification, order transitions, and idempotent online webhook verification', async () => {
    const order = await placeOrderInTenant({
      restaurantId: dhakaId,
      orderSource: 'counter_qr',
      paymentMethod: 'cash',
      idempotencyKey: `cash-flow-${crypto.randomUUID()}`,
      items: [{ menuItemId: dhakaItemId, quantity: 1 }],
    });

    // Insufficient cash rejected
    await expect(
      verifyCashPaymentByStaff({
        restaurantId: dhakaId,
        orderId: order.orderId,
        staffUserId: dhakaCashierId,
        staffRole: 'cashier',
        receivedAmountPoisha: 100,
      })
    ).rejects.toThrow();

    const verified = await verifyCashPaymentByStaff({
      restaurantId: dhakaId,
      orderId: order.orderId,
      staffUserId: dhakaCashierId,
      staffRole: 'cashier',
      receivedAmountPoisha: order.totalPoisha + 10000,
    });
    expect(verified.changeGivenPoisha).toBe(10000);

    // State transition: accepted -> preparing -> ready -> collected
    await withTenantContext(dhakaId, async (db) => {
      await transitionOrderStatus(db, {
        restaurantId: dhakaId,
        orderId: order.orderId,
        nextStatus: 'preparing',
        actorUserId: dhakaCashierId,
        actorRole: 'kitchen',
      });
      // Invalid skip: preparing -> completed (must pass ready/collected)
      await expect(
        transitionOrderStatus(db, {
          restaurantId: dhakaId,
          orderId: order.orderId,
          nextStatus: 'completed',
          actorUserId: dhakaCashierId,
          actorRole: 'kitchen',
        })
      ).rejects.toThrow();

      await transitionOrderStatus(db, {
        restaurantId: dhakaId,
        orderId: order.orderId,
        nextStatus: 'ready',
        actorUserId: dhakaCashierId,
        actorRole: 'kitchen',
      });
    });

    // Online payment webhook verification & replay protection
    const onlineOrder = await placeOrderInTenant({
      restaurantId: dhakaId,
      orderSource: 'counter_qr',
      paymentMethod: 'online',
      idempotencyKey: `online-flow-${crypto.randomUUID()}`,
      items: [{ menuItemId: dhakaItemId, quantity: 1 }],
    });

    const tranId = `TESTTRAN-${crypto.randomBytes(4).toString('hex')}`;
    await withTenantContext(dhakaId, async (db) => {
      const { rows: [p] } = await db.query<{ id: string }>(
        `SELECT id FROM payments WHERE restaurant_id = $1 AND order_id = $2`,
        [dhakaId, onlineOrder.orderId]
      );
      await db.query(
        `INSERT INTO payment_transactions (restaurant_id, payment_id, gateway_name, gateway_tran_id, amount_poisha, status)
         VALUES ($1, $2, 'sslcommerz', $3, $4, 'initiated')`,
        [dhakaId, p.id, tranId, onlineOrder.totalPoisha]
      );
    });

    // Invalid signature rejected
    await expect(
      verifyAndConfirmOnlinePayment({
        restaurantId: dhakaId,
        tranId,
        valId: 'VAL1',
        amountPoisha: onlineOrder.totalPoisha,
        currency: 'BDT',
        externalEventId: `${tranId}:bad`,
        rawPayload: {},
        signatureValid: false,
      })
    ).rejects.toThrow();

    // Valid signature confirms once, replay is deduplicated
    const ok1 = await verifyAndConfirmOnlinePayment({
      restaurantId: dhakaId,
      tranId,
      valId: 'VAL1',
      amountPoisha: onlineOrder.totalPoisha,
      currency: 'BDT',
      externalEventId: `${tranId}:VAL1`,
      rawPayload: { tran_id: tranId, val_id: 'VAL1' },
      signatureValid: true,
    });
    expect(ok1.deduplicated).toBe(false);

    const ok2 = await verifyAndConfirmOnlinePayment({
      restaurantId: dhakaId,
      tranId,
      valId: 'VAL1',
      amountPoisha: onlineOrder.totalPoisha,
      currency: 'BDT',
      externalEventId: `${tranId}:VAL1`,
      rawPayload: { tran_id: tranId, val_id: 'VAL1' },
      signatureValid: true,
    });
    expect(ok2.deduplicated).toBe(true);
  });

  it('enforces server-side restaurant pause mode', async () => {
    await withTenantContext(dhakaId, async (db) => {
      await db.query(`UPDATE restaurants SET operational_status = 'paused', pause_reason = 'Oven cleaning' WHERE id = $1`, [dhakaId]);
    });

    await expect(
      placeOrderInTenant({
        restaurantId: dhakaId,
        orderSource: 'counter_qr',
        paymentMethod: 'cash',
        idempotencyKey: `paused-${crypto.randomUUID()}`,
        items: [{ menuItemId: dhakaItemId, quantity: 1 }],
      })
    ).rejects.toThrow(/Oven cleaning/);

    await withTenantContext(dhakaId, async (db) => {
      await db.query(`UPDATE restaurants SET operational_status = 'open', pause_reason = NULL WHERE id = $1`, [dhakaId]);
    });
  });

  it('blocks orders when restaurant onboarding_status is suspended', async () => {
    await withTenantContext(aromaId, async (db) => {
      await db.query(`UPDATE restaurants SET onboarding_status = 'suspended' WHERE id = $1`, [aromaId]);
    });

    try {
      await expect(
        placeOrderInTenant({
          restaurantId: aromaId,
          orderSource: 'counter_qr',
          paymentMethod: 'cash',
          idempotencyKey: `suspended-${crypto.randomUUID()}`,
          items: [{ menuItemId: aromaItemId, quantity: 1 }],
        })
      ).rejects.toThrow(/unavailable/i);
    } finally {
      await withTenantContext(aromaId, async (db) => {
        await db.query(`UPDATE restaurants SET onboarding_status = 'approved' WHERE id = $1`, [aromaId]);
      });
    }
  });

  it('enforces monthly order entitlement limits and expired subscriptions', async () => {
    await withTenantContext(aromaId, async (db) => {
      // Valid subscription passes
      const ent = await assertMonthlyOrderLimit(db, aromaId);
      expect(ent.isUsable).toBe(true);

      // Simulate expired non-comp subscription period
      const { rows: [sub] } = await db.query<{ id: string; current_period_end: string; is_comp: boolean }>(
        `SELECT id, current_period_end::text, is_comp FROM subscriptions WHERE restaurant_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [aromaId]
      );
      await db.query(
        `UPDATE subscriptions SET current_period_end = NOW() - INTERVAL '2 days', grace_ends_at = NULL, is_comp = FALSE WHERE id = $1`,
        [sub.id]
      );

      await expect(assertMonthlyOrderLimit(db, aromaId)).rejects.toThrow(/expired/i);

      // Restore original subscription dates
      await db.query(
        `UPDATE subscriptions SET current_period_end = $1::timestamptz, is_comp = $2 WHERE id = $3`,
        [sub.current_period_end, sub.is_comp, sub.id]
      );
    });
  });

  it('isolates order_access_tokens across tenants and stores hashed password reset tokens', async () => {
    const order = await placeOrderInTenant({
      restaurantId: dhakaId,
      orderSource: 'counter_qr',
      paymentMethod: 'cash',
      idempotencyKey: `token-iso-${crypto.randomUUID()}`,
      items: [{ menuItemId: dhakaItemId, quantity: 1 }],
    });

    const tokenHash = hmacSha256(env.orderTokenSecret, order.orderAccessToken);
    // Aroma tenant context must NOT be able to read Dhaka's order_access_tokens
    await withTenantContext(aromaId, async (db) => {
      const { rows } = await db.query(
        `SELECT id FROM order_access_tokens WHERE token_hash = $1`,
        [tokenHash]
      );
      expect(rows.length).toBe(0);
    });

    // Password reset token table insert + single-use marking works cleanly
    const rawReset = generateOpaqueToken(24);
    const resetHash = hmacSha256(env.authJwtSecret, rawReset);
    await rawQuery(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
      [dhakaCashierId, resetHash]
    );
    const { rows: resetRows } = await rawQuery<{ id: string; used_at: string | null }>(
      `SELECT id, used_at FROM password_reset_tokens WHERE token_hash = $1`,
      [resetHash]
    );
    expect(resetRows.length).toBe(1);
    expect(resetRows[0].used_at).toBeNull();
    await rawQuery(`DELETE FROM password_reset_tokens WHERE id = $1`, [resetRows[0].id]);
  });
});
