import crypto from 'crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withTenantContext } from '@/lib/db';
import {
  earnLoyaltyPointsForOrder,
  expireOverduePointsForAccount,
  getOrCreateLoyaltyAccount,
  getOrCreateLoyaltyProgram,
  getRestaurantCrmSummary,
  recalculateRestaurantLoyaltyTiers,
  redeemLoyaltyReward,
  reverseLoyaltyPointsForRefund,
  validateAndConsumeLoyaltyVoucher,
} from '@/lib/loyalty/engine';
import { ensureTenantCustomerProfile } from '@/lib/customers/identity';
import { placeOrderInTenant } from '@/lib/orders/engine';

describe('Phase 12: Customer CRM, Loyalty & Rewards — Concurrency, Reversals, Expiry & RLS', () => {
  let dhakaId = '';
  let aromaId = '';
  let dhakaItemId = '';
  let userId = '';
  let customerId = '';
  let rewardId = '';

  beforeAll(async () => {
    await ensureBootstrapped();
    const { rows: rests } = await rawQuery<{ id: string; slug: string }>(
      `SELECT id, slug FROM restaurants WHERE slug IN ('demo-bistro', 'cafe-aroma')`
    );
    dhakaId = rests.find((r) => r.slug === 'demo-bistro')!.id;
    aromaId = rests.find((r) => r.slug === 'cafe-aroma')!.id;

    const email = `p12-loy-${Date.now()}@example.com`;
    const phone = `017${Math.floor(10000000 + Math.random() * 89999999)}`;
    const { rows: [u] } = await rawQuery<{ id: string }>(
      `INSERT INTO users (email, phone, is_active, email_verified_at) VALUES ($1, $2, TRUE, NOW()) RETURNING id`,
      [email, phone]
    );
    userId = u.id;
    await rawQuery(`INSERT INTO user_profiles (user_id, full_name) VALUES ($1, 'Phase12 VIP')`, [userId]);

    await withTenantContext(dhakaId, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM menu_items WHERE restaurant_id = $1 AND availability_status = 'in_stock' AND is_published = TRUE LIMIT 1`,
        [dhakaId]
      );
      dhakaItemId = rows[0].id;

      await getOrCreateLoyaltyProgram(db, dhakaId);
      await db.query(
        `UPDATE loyalty_programs
         SET is_active = TRUE, earn_mode = 'spend', points_per_100_bdt = 20,
             min_redeem_points = 50, reward_expiry_days = 180,
             silver_threshold_points = 100, gold_threshold_points = 500
         WHERE restaurant_id = $1`,
        [dhakaId]
      );

      const { customerId: cId } = await ensureTenantCustomerProfile(db, {
        restaurantId: dhakaId,
        userId,
      });
      customerId = cId;

      const { rows: [rw] } = await db.query<{ id: string }>(
        `INSERT INTO loyalty_rewards (restaurant_id, name, points_required, reward_type, reward_value, is_active)
         VALUES ($1, '৳100 Off Voucher', 100, 'discount_poisha', 10000, TRUE) RETURNING id`,
        [dhakaId]
      );
      rewardId = rw.id;
    });
  });

  it('earns points idempotently on paid registered orders and excludes guest orders', async () => {
    const order = await placeOrderInTenant({
      restaurantId: dhakaId,
      orderSource: 'takeaway',
      paymentMethod: 'cash',
      customerUserId: userId,
      customerName: 'Phase12 VIP',
      idempotencyKey: `p12-earn-${crypto.randomUUID()}`,
      items: [{ menuItemId: dhakaItemId, quantity: 3, addonIds: [] }],
    });

    const guestOrder = await placeOrderInTenant({
      restaurantId: dhakaId,
      orderSource: 'takeaway',
      paymentMethod: 'cash',
      customerUserId: null,
      customerName: 'Guest',
      idempotencyKey: `p12-guest-${crypto.randomUUID()}`,
      items: [{ menuItemId: dhakaItemId, quantity: 1, addonIds: [] }],
    });

    await withTenantContext(dhakaId, async (db) => {
      await db.query(`UPDATE orders SET payment_status = 'paid' WHERE id IN ($1, $2)`, [
        order.orderId,
        guestOrder.orderId,
      ]);

      const first = await earnLoyaltyPointsForOrder(db, { restaurantId: dhakaId, orderId: order.orderId });
      expect(first.earned).toBeGreaterThan(0);

      // Duplicate earn call must be blocked
      const second = await earnLoyaltyPointsForOrder(db, { restaurantId: dhakaId, orderId: order.orderId });
      expect(second.earned).toBe(0);

      // Guest order must earn 0
      const guestEarn = await earnLoyaltyPointsForOrder(db, { restaurantId: dhakaId, orderId: guestOrder.orderId });
      expect(guestEarn.earned).toBe(0);
    });
  });

  it('prevents concurrent over-redemption and enforces cross-tenant RLS isolation', async () => {
    // Give customer exact 120 points (enough for ONE 100-pt reward, NOT two)
    await withTenantContext(dhakaId, async (db) => {
      const acc = await getOrCreateLoyaltyAccount(db, dhakaId, customerId);
      await db.query(`UPDATE loyalty_accounts SET points_balance = 120 WHERE id = $1`, [acc.id]);
    });

    // Attempt 2 concurrent redemptions with distinct idempotency keys
    const results = await Promise.allSettled([
      withTenantContext(dhakaId, (db) =>
        redeemLoyaltyReward(db, {
          restaurantId: dhakaId,
          userId,
          rewardId,
          idempotencyKey: `conc-1-${crypto.randomUUID()}`,
        })
      ),
      withTenantContext(dhakaId, (db) =>
        redeemLoyaltyReward(db, {
          restaurantId: dhakaId,
          userId,
          rewardId,
          idempotencyKey: `conc-2-${crypto.randomUUID()}`,
        })
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    // Cross-tenant isolation: Aroma cannot see Dhaka's loyalty account or redeem Dhaka's reward
    await withTenantContext(aromaId, async (db) => {
      const { rows: accs } = await db.query(
        `SELECT id FROM loyalty_accounts WHERE restaurant_id = $1`,
        [dhakaId]
      );
      expect(accs.length).toBe(0);

      await expect(
        redeemLoyaltyReward(db, {
          restaurantId: aromaId,
          userId,
          rewardId,
          idempotencyKey: `x-tenant-${crypto.randomUUID()}`,
        })
      ).rejects.toThrow();
    });
  });

  it('reverses points proportionally on refund and expires overdue points', async () => {
    await withTenantContext(dhakaId, async (db) => {
      const acc = await getOrCreateLoyaltyAccount(db, dhakaId, customerId);
      await db.query(`UPDATE loyalty_accounts SET points_balance = 200 WHERE id = $1`, [acc.id]);

      // Find an earn tx
      const { rows: [earnTx] } = await db.query<{ order_id: string; points_delta: number }>(
        `SELECT order_id, points_delta FROM loyalty_transactions
         WHERE restaurant_id = $1 AND loyalty_account_id = $2 AND tx_type = 'earn' LIMIT 1`,
        [dhakaId, acc.id]
      );
      const refundId = crypto.randomUUID();
      const rev1 = await reverseLoyaltyPointsForRefund(db, {
        restaurantId: dhakaId,
        orderId: earnTx.order_id,
        refundId,
        refundAmountPoisha: 50000,
        orderTotalPoisha: 100000,
      });
      expect(rev1.reversed).toBeGreaterThan(0);

      // Idempotent refund reversal
      const rev2 = await reverseLoyaltyPointsForRefund(db, {
        restaurantId: dhakaId,
        orderId: earnTx.order_id,
        refundId,
        refundAmountPoisha: 50000,
        orderTotalPoisha: 100000,
      });
      expect(rev2.reversed).toBe(0);

      // Insert an overdue earn tx and verify expiry
      await db.query(
        `INSERT INTO loyalty_transactions (
           restaurant_id, loyalty_account_id, tx_type, points_delta, remaining_points, expires_at
         ) VALUES ($1, $2, 'earn', 30, 30, NOW() - INTERVAL '1 day')`,
        [dhakaId, acc.id]
      );
      await db.query(`UPDATE loyalty_accounts SET points_balance = points_balance + 30 WHERE id = $1`, [acc.id]);

      const exp = await expireOverduePointsForAccount(db, {
        restaurantId: dhakaId,
        loyaltyAccountId: acc.id,
      });
      expect(exp.expiredPoints).toBe(30);

      // CRM summary works cleanly
      const crm = await getRestaurantCrmSummary(db, dhakaId, 'all');
      expect(crm.kpi.totalCustomers).toBeGreaterThan(0);
    });
  });

  it('caps cumulative partial refund reversals, blocks expired-point redemption, enforces single-use/owner vouchers, and recalculates tiers', async () => {
    // Create a second user to test cross-customer voucher rejection
    const email2 = `p12-other-${Date.now()}@example.com`;
    const phone2 = `018${Math.floor(10000000 + Math.random() * 89999999)}`;
    const { rows: [u2] } = await rawQuery<{ id: string }>(
      `INSERT INTO users (email, phone, is_active, email_verified_at) VALUES ($1, $2, TRUE, NOW()) RETURNING id`,
      [email2, phone2]
    );
    await rawQuery(`INSERT INTO user_profiles (user_id, full_name) VALUES ($1, 'Other Customer')`, [u2.id]);

    await withTenantContext(dhakaId, async (db) => {
      const acc = await getOrCreateLoyaltyAccount(db, dhakaId, customerId);

      // 1. Multiple partial refunds on a 100-pt earn order must NEVER reverse > 100 pts total
      const { rows: [o1] } = await db.query<{ id: string }>(
        `INSERT INTO orders (restaurant_id, customer_user_id, token_number, order_source, business_date, status, payment_status, payment_method, subtotal_poisha, total_poisha)
         VALUES ($1, $2, $3, 'table_qr', CURRENT_DATE, 'completed', 'paid', 'online', 100000, 100000) RETURNING id`,
        [dhakaId, userId, `M1${crypto.randomBytes(2).toString('hex').toUpperCase()}`]
      );
      await db.query(`UPDATE loyalty_accounts SET points_balance = 500, lifetime_points = 500 WHERE id = $1`, [acc.id]);
      await db.query(
        `INSERT INTO loyalty_transactions (restaurant_id, loyalty_account_id, order_id, tx_type, points_delta, remaining_points, idempotency_key)
         VALUES ($1, $2, $3, 'earn', 100, 100, $4)`,
        [dhakaId, acc.id, o1.id, `earn:${o1.id}`]
      );

      const r1 = await reverseLoyaltyPointsForRefund(db, {
        restaurantId: dhakaId,
        orderId: o1.id,
        refundId: crypto.randomUUID(),
        refundAmountPoisha: 60000,
        orderTotalPoisha: 100000,
      });
      const r2 = await reverseLoyaltyPointsForRefund(db, {
        restaurantId: dhakaId,
        orderId: o1.id,
        refundId: crypto.randomUUID(),
        refundAmountPoisha: 60000,
        orderTotalPoisha: 100000,
      });
      expect(r1.reversed).toBe(60);
      expect(r2.reversed).toBe(40); // Capped at remaining 40 (60 + 40 = 100)

      // 2. Expired points must NOT be redeemable
      await db.query(`UPDATE loyalty_accounts SET points_balance = 100 WHERE id = $1`, [acc.id]);
      await db.query(
        `UPDATE loyalty_transactions SET remaining_points = 0 WHERE loyalty_account_id = $1`,
        [acc.id]
      );
      await db.query(
        `INSERT INTO loyalty_transactions (restaurant_id, loyalty_account_id, tx_type, points_delta, remaining_points, expires_at)
         VALUES ($1, $2, 'earn', 100, 100, NOW() - INTERVAL '1 hour')`,
        [dhakaId, acc.id]
      );
      await expect(
        redeemLoyaltyReward(db, {
          restaurantId: dhakaId,
          userId,
          rewardId,
          idempotencyKey: `exp-red-${crypto.randomUUID()}`,
        })
      ).rejects.toThrow(/Insufficient/);

      // 3. Voucher single-use & cross-customer protection
      await db.query(`UPDATE loyalty_accounts SET points_balance = 150 WHERE id = $1`, [acc.id]);
      const red = await redeemLoyaltyReward(db, {
        restaurantId: dhakaId,
        userId,
        rewardId,
        idempotencyKey: `vouch-${crypto.randomUUID()}`,
      });
      // Cross-customer rejection
      await expect(
        validateAndConsumeLoyaltyVoucher(db, {
          restaurantId: dhakaId,
          userId: u2.id,
          voucherCode: red.voucherCode,
        })
      ).rejects.toThrow(/another customer/i);
      // Owner single-use succeeds once, then fails on replay
      const ok = await validateAndConsumeLoyaltyVoucher(db, {
        restaurantId: dhakaId,
        userId,
        voucherCode: red.voucherCode,
      });
      expect(ok.rewardId).toBe(rewardId);
      await expect(
        validateAndConsumeLoyaltyVoucher(db, {
          restaurantId: dhakaId,
          userId,
          voucherCode: red.voucherCode,
        })
      ).rejects.toThrow(/already been used/i);

      // 4. Tier recalculation when thresholds change
      await db.query(`UPDATE loyalty_accounts SET lifetime_points = 300 WHERE id = $1`, [acc.id]);
      await db.query(`UPDATE loyalty_programs SET silver_threshold_points = 200, gold_threshold_points = 250 WHERE restaurant_id = $1`, [dhakaId]);
      await recalculateRestaurantLoyaltyTiers(db, dhakaId);
      const { rows: [afterTier] } = await db.query<{ tier: string }>(`SELECT tier FROM loyalty_accounts WHERE id = $1`, [acc.id]);
      expect(afterTier.tier).toBe('gold');
    });
  });
});
