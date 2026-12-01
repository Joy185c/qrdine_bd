import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['coupons.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: coupons } = await db.query(
        `SELECT * FROM restaurant_coupons WHERE restaurant_id = $1 ORDER BY created_at DESC`,
        [ctx.restaurantId]
      );
      const { rows: [loyaltyProgram] } = await db.query(
        `SELECT * FROM loyalty_programs WHERE restaurant_id = $1`,
        [ctx.restaurantId]
      );
      const { rows: rewards } = await db.query(
        `SELECT * FROM loyalty_rewards WHERE restaurant_id = $1 ORDER BY points_required ASC`,
        [ctx.restaurantId]
      );
      const { rows: customers } = await db.query(
        `SELECT c.*, la.points_balance, la.tier
         FROM customers c
         LEFT JOIN loyalty_accounts la ON la.customer_id = c.id
         WHERE c.restaurant_id = $1
         ORDER BY c.total_spent_poisha DESC LIMIT 50`,
        [ctx.restaurantId]
      );
      return { coupons, loyaltyProgram: loyaltyProgram ?? null, rewards, customers };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const MarketingPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_coupon'),
    code: z.string().min(3).max(30),
    title: z.string().min(2).max(120),
    discountType: z.enum(['percentage', 'fixed_poisha']),
    discountValue: z.number().int().min(1),
    maxDiscountPoisha: z.number().int().min(0).nullable().optional(),
    minOrderPoisha: z.number().int().min(0).default(0),
    usageLimit: z.number().int().min(1).nullable().optional(),
  }),
  z.object({
    action: z.literal('toggle_coupon'),
    couponId: z.string().uuid(),
    isActive: z.boolean(),
  }),
  z.object({
    action: z.literal('update_loyalty'),
    isActive: z.boolean(),
    earnMode: z.enum(['spend', 'visits', 'orders']),
    pointsPer100Bdt: z.number().int().min(1),
    pointValuePoisha: z.number().int().min(1),
    minRedeemPoints: z.number().int().min(1),
    maxDiscountPercent: z.number().int().min(1).max(100),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['coupons.manage']);
    const body = MarketingPostSchema.parse(await req.json());

    await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'create_coupon') {
        if (body.discountType === 'percentage' && body.discountValue > 90) {
          throw new DomainError('Percentage discount cannot exceed 90%', 400, 'INVALID_DISCOUNT');
        }
        await db.query(
          `INSERT INTO restaurant_coupons (restaurant_id, code, title, discount_type, discount_value, max_discount_poisha, min_order_poisha, usage_limit)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            ctx.restaurantId,
            body.code.trim().toUpperCase(),
            body.title.trim(),
            body.discountType,
            body.discountValue,
            body.maxDiscountPoisha ?? null,
            body.minOrderPoisha,
            body.usageLimit ?? null,
          ]
        );
      } else if (body.action === 'toggle_coupon') {
        await db.query(
          `UPDATE restaurant_coupons SET is_active = $1 WHERE restaurant_id = $2 AND id = $3`,
          [body.isActive, ctx.restaurantId, body.couponId]
        );
      } else if (body.action === 'update_loyalty') {
        await db.query(
          `INSERT INTO loyalty_programs (restaurant_id, is_active, earn_mode, points_per_100_bdt, point_value_poisha, min_redeem_points, max_discount_percent)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (restaurant_id) DO UPDATE SET
             is_active = EXCLUDED.is_active,
             earn_mode = EXCLUDED.earn_mode,
             points_per_100_bdt = EXCLUDED.points_per_100_bdt,
             point_value_poisha = EXCLUDED.point_value_poisha,
             min_redeem_points = EXCLUDED.min_redeem_points,
             max_discount_percent = EXCLUDED.max_discount_percent,
             updated_at = NOW()`,
          [
            ctx.restaurantId,
            body.isActive,
            body.earnMode,
            body.pointsPer100Bdt,
            body.pointValuePoisha,
            body.minRedeemPoints,
            body.maxDiscountPercent,
          ]
        );
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
