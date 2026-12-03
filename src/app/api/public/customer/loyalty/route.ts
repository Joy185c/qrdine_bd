import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/session';
import { withPlatformContext, withTenantContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';
import { redeemLoyaltyReward } from '@/lib/loyalty/engine';

export async function GET() {
  try {
    const ctx = await requireAuth();
    const data = await withPlatformContext(async (db) => {
      const { rows: accounts } = await db.query(
        `SELECT la.id, la.restaurant_id, r.name AS restaurant_name, r.slug AS restaurant_slug,
                la.points_balance, la.lifetime_points, la.tier, la.updated_at,
                lp.is_active AS program_active, lp.earn_mode, lp.points_per_100_bdt,
                lp.point_value_poisha, lp.min_redeem_points, lp.reward_expiry_days
         FROM loyalty_accounts la
         JOIN customers c ON c.id = la.customer_id
         JOIN restaurants r ON r.id = la.restaurant_id
         LEFT JOIN loyalty_programs lp ON lp.restaurant_id = la.restaurant_id
         WHERE c.user_id = $1
         ORDER BY la.points_balance DESC, la.updated_at DESC`,
        [ctx.userId]
      );

      const { rows: rewards } = await db.query(
        `SELECT lr.id, lr.restaurant_id, r.name AS restaurant_name, lr.name, lr.description,
                lr.points_required, lr.reward_type, lr.reward_value
         FROM loyalty_rewards lr
         JOIN restaurants r ON r.id = lr.restaurant_id
         JOIN loyalty_programs lp ON lp.restaurant_id = lr.restaurant_id
         WHERE lr.is_active = TRUE AND lp.is_active = TRUE
           AND EXISTS (
             SELECT 1 FROM customers c WHERE c.restaurant_id = lr.restaurant_id AND c.user_id = $1
           )
         ORDER BY lr.points_required ASC`,
        [ctx.userId]
      );

      const { rows: redemptions } = await db.query(
        `SELECT red.id, red.restaurant_id, r.name AS restaurant_name, rw.name AS reward_name,
                red.points_spent, red.voucher_code, red.status, red.expires_at, red.created_at
         FROM loyalty_redemptions red
         JOIN customers c ON c.id = red.customer_id
         JOIN restaurants r ON r.id = red.restaurant_id
         JOIN loyalty_rewards rw ON rw.id = red.reward_id
         WHERE c.user_id = $1
         ORDER BY red.created_at DESC LIMIT 30`,
        [ctx.userId]
      );

      const { rows: transactions } = await db.query(
        `SELECT lt.id, lt.restaurant_id, r.name AS restaurant_name, lt.tx_type, lt.points_delta,
                lt.note, lt.expires_at, lt.created_at
         FROM loyalty_transactions lt
         JOIN loyalty_accounts la ON la.id = lt.loyalty_account_id
         JOIN customers c ON c.id = la.customer_id
         JOIN restaurants r ON r.id = lt.restaurant_id
         WHERE c.user_id = $1
         ORDER BY lt.created_at DESC LIMIT 50`,
        [ctx.userId]
      );

      return { accounts, rewards, redemptions, transactions };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const RedeemSchema = z.object({
  restaurantId: z.string().uuid(),
  rewardId: z.string().uuid(),
  idempotencyKey: z.string().min(8).max(120),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const body = RedeemSchema.parse(await req.json());

    const result = await withTenantContext(body.restaurantId, async (db) => {
      return redeemLoyaltyReward(db, {
        restaurantId: body.restaurantId,
        userId: ctx.userId,
        rewardId: body.rewardId,
        idempotencyKey: body.idempotencyKey,
      });
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
