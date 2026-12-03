import crypto from 'crypto';
import type { DbExecutor } from '@/lib/db';
import { DomainError } from '@/lib/api-helpers';
import { ensureTenantCustomerProfile } from '@/lib/customers/identity';

export interface LoyaltyProgramRow {
  id: string;
  restaurant_id: string;
  is_active: boolean;
  earn_mode: 'spend' | 'visits' | 'orders';
  points_per_100_bdt: number;
  points_per_visit: number;
  point_value_poisha: number;
  min_redeem_points: number;
  max_discount_percent: number;
  reward_expiry_days: number;
  silver_threshold_points: number;
  gold_threshold_points: number;
  min_order_poisha_for_earn: string;
  max_points_per_order: number | null;
}

export async function getOrCreateLoyaltyProgram(
  db: DbExecutor,
  restaurantId: string
): Promise<LoyaltyProgramRow> {
  const { rows: existing } = await db.query<LoyaltyProgramRow>(
    `SELECT * FROM loyalty_programs WHERE restaurant_id = $1 LIMIT 1`,
    [restaurantId]
  );
  if (existing.length > 0) return existing[0];

  const { rows: [created] } = await db.query<LoyaltyProgramRow>(
    `INSERT INTO loyalty_programs (restaurant_id, is_active)
     VALUES ($1, FALSE)
     ON CONFLICT (restaurant_id) DO UPDATE SET restaurant_id = EXCLUDED.restaurant_id
     RETURNING *`,
    [restaurantId]
  );
  return created;
}

function computeTier(lifetimePoints: number, prog: LoyaltyProgramRow): 'bronze' | 'silver' | 'gold' {
  if (lifetimePoints >= prog.gold_threshold_points) return 'gold';
  if (lifetimePoints >= prog.silver_threshold_points) return 'silver';
  return 'bronze';
}

export async function getOrCreateLoyaltyAccount(
  db: DbExecutor,
  restaurantId: string,
  customerId: string
): Promise<{ id: string; points_balance: number; lifetime_points: number; tier: string }> {
  const { rows: existing } = await db.query<{
    id: string;
    points_balance: number;
    lifetime_points: number;
    tier: string;
  }>(
    `SELECT id, points_balance, lifetime_points, tier
     FROM loyalty_accounts WHERE restaurant_id = $1 AND customer_id = $2 LIMIT 1`,
    [restaurantId, customerId]
  );
  if (existing.length > 0) return existing[0];

  const { rows: [created] } = await db.query<{
    id: string;
    points_balance: number;
    lifetime_points: number;
    tier: string;
  }>(
    `INSERT INTO loyalty_accounts (restaurant_id, customer_id)
     VALUES ($1, $2)
     ON CONFLICT (restaurant_id, customer_id) DO UPDATE SET customer_id = EXCLUDED.customer_id
     RETURNING id, points_balance, lifetime_points, tier`,
    [restaurantId, customerId]
  );
  return created;
}

export async function expireOverduePointsForAccount(
  db: DbExecutor,
  params: { restaurantId: string; loyaltyAccountId: string }
): Promise<{ expiredPoints: number }> {
  const { rows: overdue } = await db.query<{ id: string; remaining_points: number }>(
    `SELECT id, remaining_points
     FROM loyalty_transactions
     WHERE restaurant_id = $1
       AND loyalty_account_id = $2
       AND tx_type = 'earn'
       AND remaining_points > 0
       AND expired_at IS NULL
       AND expires_at IS NOT NULL
       AND expires_at <= NOW()
     FOR UPDATE`,
    [params.restaurantId, params.loyaltyAccountId]
  );

  if (overdue.length === 0) return { expiredPoints: 0 };

  const { rows: [acc] } = await db.query<{ points_balance: number }>(
    `SELECT points_balance FROM loyalty_accounts WHERE restaurant_id = $1 AND id = $2 FOR UPDATE`,
    [params.restaurantId, params.loyaltyAccountId]
  );
  if (!acc) return { expiredPoints: 0 };

  let totalToExpire = 0;
  for (const row of overdue) {
    totalToExpire += row.remaining_points;
    await db.query(
      `UPDATE loyalty_transactions SET remaining_points = 0, expired_at = NOW() WHERE id = $1`,
      [row.id]
    );
  }

  const actualDeduct = Math.min(acc.points_balance, totalToExpire);
  if (actualDeduct > 0) {
    await db.query(
      `UPDATE loyalty_accounts SET points_balance = points_balance - $1, updated_at = NOW() WHERE id = $2`,
      [actualDeduct, params.loyaltyAccountId]
    );
    await db.query(
      `INSERT INTO loyalty_transactions (restaurant_id, loyalty_account_id, tx_type, points_delta, note)
       VALUES ($1, $2, 'expire', $3, 'Points expired per program expiry policy')`,
      [params.restaurantId, params.loyaltyAccountId, -actualDeduct]
    );
  }

  return { expiredPoints: actualDeduct };
}

/**
 * Awards loyalty points once a real order payment is confirmed.
 * Guest orders are excluded; registered customers earn idempotently.
 */
export async function earnLoyaltyPointsForOrder(
  db: DbExecutor,
  params: { restaurantId: string; orderId: string }
): Promise<{ earned: number; reason?: string }> {
  const prog = await getOrCreateLoyaltyProgram(db, params.restaurantId);
  if (!prog.is_active) return { earned: 0, reason: 'Loyalty program is inactive' };

  const { rows: [ord] } = await db.query<{
    id: string;
    customer_user_id: string | null;
    total_poisha: string;
    payment_status: string;
    customer_name: string | null;
    customer_phone: string | null;
  }>(
    `SELECT id, customer_user_id, total_poisha::text, payment_status, customer_name, customer_phone
     FROM orders WHERE restaurant_id = $1 AND id = $2 LIMIT 1`,
    [params.restaurantId, params.orderId]
  );
  if (!ord || ord.payment_status !== 'paid') return { earned: 0, reason: 'Order not paid' };
  if (!ord.customer_user_id) return { earned: 0, reason: 'Guest order excluded from loyalty' };

  const totalPoisha = Number(ord.total_poisha || 0);
  if (totalPoisha < Number(prog.min_order_poisha_for_earn || 0)) {
    return { earned: 0, reason: 'Order below minimum earn threshold' };
  }

  const { customerId } = await ensureTenantCustomerProfile(db, {
    restaurantId: params.restaurantId,
    userId: ord.customer_user_id,
    displayName: ord.customer_name,
    phone: ord.customer_phone,
  });

  const acc = await getOrCreateLoyaltyAccount(db, params.restaurantId, customerId);
  const idemKey = `earn:${ord.id}`;

  const { rows: dup } = await db.query(
    `SELECT id FROM loyalty_transactions WHERE restaurant_id = $1 AND idempotency_key = $2 LIMIT 1`,
    [params.restaurantId, idemKey]
  );
  if (dup.length > 0) return { earned: 0, reason: 'Duplicate earn prevented' };

  let points = 0;
  if (prog.earn_mode === 'spend') {
    points = Math.floor((totalPoisha / 10000) * prog.points_per_100_bdt);
  } else {
    points = prog.points_per_visit;
  }
  if (prog.max_points_per_order !== null && prog.max_points_per_order > 0) {
    points = Math.min(points, prog.max_points_per_order);
  }
  if (points <= 0) return { earned: 0, reason: 'Zero points calculated' };

  const nextLifetime = acc.lifetime_points + points;
  const nextTier = computeTier(nextLifetime, prog);

  await db.query(
    `UPDATE loyalty_accounts
     SET points_balance = points_balance + $1,
         lifetime_points = lifetime_points + $1,
         tier = $2,
         updated_at = NOW()
     WHERE restaurant_id = $3 AND id = $4`,
    [points, nextTier, params.restaurantId, acc.id]
  );

  await db.query(
    `INSERT INTO loyalty_transactions (
       restaurant_id, loyalty_account_id, order_id, tx_type, points_delta,
       remaining_points, idempotency_key, note, expires_at
     ) VALUES ($1, $2, $3, 'earn', $4, $4, $5, $6, NOW() + make_interval(days => $7::int))`,
    [
      params.restaurantId,
      acc.id,
      ord.id,
      points,
      idemKey,
      `Earned from paid order`,
      prog.reward_expiry_days,
    ]
  );

  return { earned: points };
}

/**
 * Concurrency-safe reward redemption using FOR UPDATE row lock + idempotency key.
 */
export async function redeemLoyaltyReward(
  db: DbExecutor,
  params: {
    restaurantId: string;
    userId: string;
    rewardId: string;
    idempotencyKey: string;
  }
): Promise<{
  deduplicated: boolean;
  voucherCode: string;
  pointsSpent: number;
  remainingBalance: number;
}> {
  const { rows: [existing] } = await db.query<{
    voucher_code: string;
    points_spent: number;
  }>(
    `SELECT voucher_code, points_spent FROM loyalty_redemptions
     WHERE restaurant_id = $1 AND idempotency_key = $2 LIMIT 1`,
    [params.restaurantId, params.idempotencyKey]
  );
  if (existing) {
    return {
      deduplicated: true,
      voucherCode: existing.voucher_code,
      pointsSpent: existing.points_spent,
      remainingBalance: 0,
    };
  }

  const prog = await getOrCreateLoyaltyProgram(db, params.restaurantId);
  if (!prog.is_active) throw new DomainError('Loyalty program is not active for this restaurant.', 400, 'LOYALTY_INACTIVE');

  const { rows: [reward] } = await db.query<{
    id: string;
    name: string;
    points_required: number;
    is_active: boolean;
  }>(
    `SELECT id, name, points_required, is_active FROM loyalty_rewards
     WHERE restaurant_id = $1 AND id = $2 LIMIT 1`,
    [params.restaurantId, params.rewardId]
  );
  if (!reward || !reward.is_active) {
    throw new DomainError('Selected reward is unavailable.', 404, 'REWARD_NOT_FOUND');
  }
  if (reward.points_required < prog.min_redeem_points) {
    throw new DomainError(`Minimum ${prog.min_redeem_points} points required to redeem.`, 400, 'BELOW_MIN_REDEEM');
  }

  const { customerId } = await ensureTenantCustomerProfile(db, {
    restaurantId: params.restaurantId,
    userId: params.userId,
  });

  const acc = await getOrCreateLoyaltyAccount(db, params.restaurantId, customerId);
  await expireOverduePointsForAccount(db, { restaurantId: params.restaurantId, loyaltyAccountId: acc.id });

  const { rows: [lockedAcc] } = await db.query<{ points_balance: number }>(
    `SELECT points_balance FROM loyalty_accounts
     WHERE restaurant_id = $1 AND id = $2 FOR UPDATE`,
    [params.restaurantId, acc.id]
  );
  if (!lockedAcc || lockedAcc.points_balance < reward.points_required) {
    throw new DomainError('Insufficient loyalty points balance.', 409, 'INSUFFICIENT_POINTS');
  }

  const nextBalance = lockedAcc.points_balance - reward.points_required;
  await db.query(
    `UPDATE loyalty_accounts SET points_balance = $1, updated_at = NOW() WHERE id = $2`,
    [nextBalance, acc.id]
  );

  // Consume FIFO from remaining_points of active earn transactions
  let toConsume = reward.points_required;
  const { rows: earnBatches } = await db.query<{ id: string; remaining_points: number }>(
    `SELECT id, remaining_points FROM loyalty_transactions
     WHERE restaurant_id = $1 AND loyalty_account_id = $2
       AND tx_type = 'earn' AND remaining_points > 0
     ORDER BY expires_at ASC NULLS LAST, created_at ASC`,
    [params.restaurantId, acc.id]
  );
  for (const b of earnBatches) {
    if (toConsume <= 0) break;
    const take = Math.min(b.remaining_points, toConsume);
    await db.query(
      `UPDATE loyalty_transactions SET remaining_points = remaining_points - $1 WHERE id = $2`,
      [take, b.id]
    );
    toConsume -= take;
  }

  const txIdem = `redeem:${params.idempotencyKey}`;
  await db.query(
    `INSERT INTO loyalty_transactions (
       restaurant_id, loyalty_account_id, reward_id, tx_type, points_delta, idempotency_key, note
     ) VALUES ($1, $2, $3, 'redeem', $4, $5, $6)`,
    [params.restaurantId, acc.id, reward.id, -reward.points_required, txIdem, `Redeemed: ${reward.name}`]
  );

  const voucherCode = `REW-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  await db.query(
    `INSERT INTO loyalty_redemptions (
       restaurant_id, loyalty_account_id, customer_id, reward_id,
       points_spent, voucher_code, status, idempotency_key, expires_at
     ) VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, NOW() + make_interval(days => $8::int))`,
    [params.restaurantId, acc.id, customerId, reward.id, reward.points_required, voucherCode, params.idempotencyKey, prog.reward_expiry_days]
  );

  return {
    deduplicated: false,
    voucherCode,
    pointsSpent: reward.points_required,
    remainingBalance: nextBalance,
  };
}

/**
 * Validates and atomically consumes a single-use reward voucher for the owning
 * customer within the issuing restaurant only.
 */
export async function validateAndConsumeLoyaltyVoucher(
  db: DbExecutor,
  params: {
    restaurantId: string;
    userId: string;
    voucherCode: string;
    orderId?: string | null;
  }
): Promise<{ redemptionId: string; rewardId: string; rewardType: string; rewardValue: number }> {
  const { customerId } = await ensureTenantCustomerProfile(db, {
    restaurantId: params.restaurantId,
    userId: params.userId,
  });

  const { rows: [row] } = await db.query<{
    id: string;
    customer_id: string;
    reward_id: string;
    status: string;
    expires_at: string | null;
    reward_type: string;
    reward_value: number;
  }>(
    `SELECT red.id, red.customer_id, red.reward_id, red.status, red.expires_at,
            rw.reward_type, rw.reward_value
     FROM loyalty_redemptions red
     JOIN loyalty_rewards rw ON rw.id = red.reward_id
     WHERE red.restaurant_id = $1 AND red.voucher_code = $2
     FOR UPDATE`,
    [params.restaurantId, params.voucherCode.trim().toUpperCase()]
  );

  if (!row) throw new DomainError('Voucher not found for this restaurant.', 404, 'VOUCHER_NOT_FOUND');
  if (row.customer_id !== customerId) {
    throw new DomainError('This voucher belongs to another customer.', 403, 'VOUCHER_FORBIDDEN');
  }
  if (row.status !== 'active') {
    throw new DomainError(`Voucher has already been ${row.status}.`, 409, 'VOUCHER_NOT_ACTIVE');
  }
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    await db.query(`UPDATE loyalty_redemptions SET status = 'expired' WHERE id = $1`, [row.id]);
    throw new DomainError('Voucher has expired.', 409, 'VOUCHER_EXPIRED');
  }

  await db.query(
    `UPDATE loyalty_redemptions
     SET status = 'used', used_order_id = $2
     WHERE id = $1 AND status = 'active'`,
    [row.id, params.orderId ?? null]
  );

  return {
    redemptionId: row.id,
    rewardId: row.reward_id,
    rewardType: row.reward_type,
    rewardValue: row.reward_value,
  };
}

/**
 * Reverses loyalty points proportionally when a refund is approved.
 * Caps cumulative reversals at the original earned points for the order and recalculates tier.
 */
export async function reverseLoyaltyPointsForRefund(
  db: DbExecutor,
  params: {
    restaurantId: string;
    orderId: string;
    refundId: string;
    refundAmountPoisha: number;
    orderTotalPoisha: number;
  }
): Promise<{ reversed: number }> {
  const idemKey = `reverse:${params.refundId}`;
  const { rows: dup } = await db.query(
    `SELECT id FROM loyalty_transactions WHERE restaurant_id = $1 AND idempotency_key = $2 LIMIT 1`,
    [params.restaurantId, idemKey]
  );
  if (dup.length > 0) return { reversed: 0 };

  const { rows: [earnTx] } = await db.query<{
    id: string;
    loyalty_account_id: string;
    points_delta: number;
    remaining_points: number;
  }>(
    `SELECT id, loyalty_account_id, points_delta, remaining_points
     FROM loyalty_transactions
     WHERE restaurant_id = $1 AND order_id = $2 AND tx_type = 'earn'
     LIMIT 1`,
    [params.restaurantId, params.orderId]
  );
  if (!earnTx || earnTx.points_delta <= 0) return { reversed: 0 };

  const { rows: [revAgg] } = await db.query<{ total_reversed: string }>(
    `SELECT COALESCE(SUM(ABS(points_delta)), 0)::text AS total_reversed
     FROM loyalty_transactions
     WHERE restaurant_id = $1 AND order_id = $2 AND tx_type = 'reverse'`,
    [params.restaurantId, params.orderId]
  );
  const alreadyReversed = Number(revAgg?.total_reversed ?? 0);
  const maxReversible = Math.max(0, earnTx.points_delta - alreadyReversed);
  if (maxReversible <= 0) return { reversed: 0 };

  const ratio = params.orderTotalPoisha > 0 ? Math.min(1, params.refundAmountPoisha / params.orderTotalPoisha) : 1;
  const proportional = Math.max(1, Math.round(earnTx.points_delta * ratio));
  const targetReverse = Math.min(maxReversible, proportional);

  const { rows: [acc] } = await db.query<{ points_balance: number; lifetime_points: number }>(
    `SELECT points_balance, lifetime_points FROM loyalty_accounts
     WHERE restaurant_id = $1 AND id = $2 FOR UPDATE`,
    [params.restaurantId, earnTx.loyalty_account_id]
  );
  if (!acc) return { reversed: 0 };

  const actualReverse = Math.min(acc.points_balance, targetReverse);
  if (actualReverse <= 0) return { reversed: 0 };

  const prog = await getOrCreateLoyaltyProgram(db, params.restaurantId);
  const nextLifetime = Math.max(0, acc.lifetime_points - actualReverse);
  const nextTier = computeTier(nextLifetime, prog);

  await db.query(
    `UPDATE loyalty_accounts
     SET points_balance = points_balance - $1,
         lifetime_points = $2,
         tier = $3,
         updated_at = NOW()
     WHERE id = $4`,
    [actualReverse, nextLifetime, nextTier, earnTx.loyalty_account_id]
  );

  await db.query(
    `UPDATE loyalty_transactions SET remaining_points = GREATEST(0, remaining_points - $1) WHERE id = $2`,
    [actualReverse, earnTx.id]
  );

  await db.query(
    `INSERT INTO loyalty_transactions (
       restaurant_id, loyalty_account_id, order_id, tx_type, points_delta, idempotency_key, note
     ) VALUES ($1, $2, $3, 'reverse', $4, $5, $6)`,
    [params.restaurantId, earnTx.loyalty_account_id, params.orderId, -actualReverse, idemKey, 'Points reversed due to refund']
  );

  return { reversed: actualReverse };
}

export async function recalculateRestaurantLoyaltyTiers(
  db: DbExecutor,
  restaurantId: string
): Promise<void> {
  const prog = await getOrCreateLoyaltyProgram(db, restaurantId);
  await db.query(
    `UPDATE loyalty_accounts
     SET tier = CASE
       WHEN lifetime_points >= $2 THEN 'gold'
       WHEN lifetime_points >= $3 THEN 'silver'
       ELSE 'bronze'
     END,
     updated_at = NOW()
     WHERE restaurant_id = $1`,
    [restaurantId, prog.gold_threshold_points, prog.silver_threshold_points]
  );
}

export async function getRestaurantCrmSummary(
  db: DbExecutor,
  restaurantId: string,
  segment: 'all' | 'repeat' | 'vip' | 'verified' | 'opted_in' = 'all'
) {
  const netCte = `
    WITH cust_orders AS (
      SELECT
        c.id AS customer_id,
        COUNT(DISTINCT o.id) FILTER (
          WHERE o.status NOT IN ('cancelled', 'rejected')
            AND o.payment_status IN ('paid', 'partially_refunded')
        )::int AS net_orders,
        COALESCE(SUM(
          CASE
            WHEN o.status NOT IN ('cancelled', 'rejected')
              AND o.payment_status IN ('paid', 'partially_refunded', 'refunded')
            THEN GREATEST(0, o.total_poisha - COALESCE(p.refunded_amount_poisha, 0))
            ELSE 0
          END
        ), 0)::bigint AS net_ltv_poisha
      FROM customers c
      LEFT JOIN customer_order_links col ON col.customer_id = c.id AND col.restaurant_id = c.restaurant_id
      LEFT JOIN orders o ON o.id = col.order_id AND o.restaurant_id = c.restaurant_id
      LEFT JOIN payments p ON p.order_id = o.id AND p.restaurant_id = c.restaurant_id
      WHERE c.restaurant_id = $1
      GROUP BY c.id
    )
  `;

  const { rows: [kpi] } = await db.query<{
    total_customers: string;
    repeat_customers: string;
    verified_customers: string;
    opted_in_customers: string;
    total_ltv_poisha: string;
    total_orders_sum: string;
  }>(
    `${netCte}
     SELECT
       COUNT(*)::text AS total_customers,
       COUNT(*) FILTER (WHERE co.net_orders >= 2)::text AS repeat_customers,
       COUNT(*) FILTER (WHERE u.id IS NOT NULL AND u.is_active = TRUE AND u.email_verified_at IS NOT NULL)::text AS verified_customers,
       COUNT(*) FILTER (WHERE c.marketing_opt_in = TRUE)::text AS opted_in_customers,
       COALESCE(SUM(co.net_ltv_poisha), 0)::text AS total_ltv_poisha,
       COALESCE(SUM(co.net_orders), 0)::text AS total_orders_sum
     FROM customers c
     JOIN cust_orders co ON co.customer_id = c.id
     LEFT JOIN users u ON u.id = c.user_id
     WHERE c.restaurant_id = $1`,
    [restaurantId]
  );

  let segFilter = '';
  if (segment === 'repeat') segFilter = 'AND co.net_orders >= 2';
  else if (segment === 'vip') segFilter = "AND COALESCE(la.tier, 'bronze') IN ('silver', 'gold')";
  else if (segment === 'verified') segFilter = 'AND u.id IS NOT NULL AND u.is_active = TRUE AND u.email_verified_at IS NOT NULL';
  else if (segment === 'opted_in') segFilter = 'AND c.marketing_opt_in = TRUE';

  const { rows: customers } = await db.query(
    `${netCte}
     SELECT c.id, c.display_name, c.phone, c.email, c.marketing_opt_in,
            co.net_orders AS total_orders, co.net_ltv_poisha::text AS total_spent_poisha,
            c.last_order_at, c.last_booking_at,
            (u.id IS NOT NULL AND u.is_active = TRUE AND u.email_verified_at IS NOT NULL) AS is_verified_customer,
            COALESCE(la.points_balance, 0) AS points_balance,
            COALESCE(la.lifetime_points, 0) AS lifetime_points,
            COALESCE(la.tier, 'bronze') AS tier
     FROM customers c
     JOIN cust_orders co ON co.customer_id = c.id
     LEFT JOIN users u ON u.id = c.user_id
     LEFT JOIN loyalty_accounts la ON la.restaurant_id = c.restaurant_id AND la.customer_id = c.id
     WHERE c.restaurant_id = $1 ${segFilter}
     ORDER BY co.net_ltv_poisha DESC, c.last_order_at DESC NULLS LAST
     LIMIT 100`,
    [restaurantId]
  );

  const totalCust = Number(kpi?.total_customers ?? 0);
  const repeatCust = Number(kpi?.repeat_customers ?? 0);
  const totalLtv = Number(kpi?.total_ltv_poisha ?? 0);
  const totalOrds = Number(kpi?.total_orders_sum ?? 0);

  return {
    kpi: {
      totalCustomers: totalCust,
      repeatCustomers: repeatCust,
      repeatRatePct: totalCust > 0 ? Math.round((repeatCust / totalCust) * 100) : 0,
      verifiedCustomers: Number(kpi?.verified_customers ?? 0),
      optedInCustomers: Number(kpi?.opted_in_customers ?? 0),
      totalLtvPoisha: totalLtv,
      avgOrderValuePoisha: totalOrds > 0 ? Math.round(totalLtv / totalOrds) : 0,
    },
    customers: customers.map((r) => ({
      ...r,
      total_spent_poisha: Number((r as { total_spent_poisha?: string }).total_spent_poisha || 0),
    })),
  };
}
