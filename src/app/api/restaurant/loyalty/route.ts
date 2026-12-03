import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';
import {
  expireOverduePointsForAccount,
  getOrCreateLoyaltyAccount,
  getOrCreateLoyaltyProgram,
  getRestaurantCrmSummary,
  recalculateRestaurantLoyaltyTiers,
} from '@/lib/loyalty/engine';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['marketing.manage']);
    const segParam = req.nextUrl.searchParams.get('segment') || 'all';
    const segment = (['all', 'repeat', 'vip', 'verified', 'opted_in'].includes(segParam)
      ? segParam
      : 'all') as 'all' | 'repeat' | 'vip' | 'verified' | 'opted_in';

    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const [crm, program] = await Promise.all([
        getRestaurantCrmSummary(db, ctx.restaurantId, segment),
        getOrCreateLoyaltyProgram(db, ctx.restaurantId),
      ]);

      const { rows: rewards } = await db.query(
        `SELECT * FROM loyalty_rewards WHERE restaurant_id = $1 ORDER BY points_required ASC`,
        [ctx.restaurantId]
      );

      const { rows: transactions } = await db.query(
        `SELECT lt.id, lt.tx_type, lt.points_delta, lt.note, lt.created_at, c.display_name AS customer_name
         FROM loyalty_transactions lt
         JOIN loyalty_accounts la ON la.id = lt.loyalty_account_id
         JOIN customers c ON c.id = la.customer_id
         WHERE lt.restaurant_id = $1
         ORDER BY lt.created_at DESC LIMIT 40`,
        [ctx.restaurantId]
      );

      return { crm, program, rewards, transactions };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const LoyaltyActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_program'),
    isActive: z.boolean(),
    earnMode: z.enum(['spend', 'visits', 'orders']),
    pointsPer100Bdt: z.number().int().min(1).max(1000),
    pointsPerVisit: z.number().int().min(1).max(1000),
    pointValuePoisha: z.number().int().min(10).max(10000),
    minRedeemPoints: z.number().int().min(1).max(100000),
    maxDiscountPercent: z.number().int().min(1).max(100),
    rewardExpiryDays: z.number().int().min(7).max(3650),
    silverThresholdPoints: z.number().int().min(10),
    goldThresholdPoints: z.number().int().min(20),
    minOrderPoishaForEarn: z.number().int().min(0),
    maxPointsPerOrder: z.number().int().min(1).nullable().optional(),
  }),
  z.object({
    action: z.literal('create_reward'),
    name: z.string().min(2).max(100),
    description: z.string().max(240).optional(),
    pointsRequired: z.number().int().min(1),
    rewardType: z.enum(['discount_poisha', 'discount_percent', 'free_item']),
    rewardValue: z.number().int().min(1),
  }),
  z.object({
    action: z.literal('toggle_reward'),
    rewardId: z.string().uuid(),
    isActive: z.boolean(),
  }),
  z.object({
    action: z.literal('adjust_points'),
    customerId: z.string().uuid(),
    pointsDelta: z.number().int().refine((v) => v !== 0),
    note: z.string().min(2).max(200),
    idempotencyKey: z.string().min(6).max(120),
  }),
  z.object({
    action: z.literal('run_expiry'),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['marketing.manage']);
    const body = LoyaltyActionSchema.parse(await req.json());

    const result = await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'update_program') {
        await getOrCreateLoyaltyProgram(db, ctx.restaurantId);
        const { rows: [updated] } = await db.query(
          `UPDATE loyalty_programs SET
             is_active = $2,
             earn_mode = $3,
             points_per_100_bdt = $4,
             points_per_visit = $5,
             point_value_poisha = $6,
             min_redeem_points = $7,
             max_discount_percent = $8,
             reward_expiry_days = $9,
             silver_threshold_points = $10,
             gold_threshold_points = $11,
             min_order_poisha_for_earn = $12,
             max_points_per_order = $13,
             updated_at = NOW()
           WHERE restaurant_id = $1
           RETURNING *`,
          [
            ctx.restaurantId,
            body.isActive,
            body.earnMode,
            body.pointsPer100Bdt,
            body.pointsPerVisit,
            body.pointValuePoisha,
            body.minRedeemPoints,
            body.maxDiscountPercent,
            body.rewardExpiryDays,
            body.silverThresholdPoints,
            body.goldThresholdPoints,
            body.minOrderPoishaForEarn,
            body.maxPointsPerOrder ?? null,
          ]
        );
        await recalculateRestaurantLoyaltyTiers(db, ctx.restaurantId);
        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'loyalty.program_updated',
          entityType: 'loyalty_programs',
          entityId: updated.id as string,
        });
        return { program: updated };
      }

      if (body.action === 'create_reward') {
        const { rows: [reward] } = await db.query(
          `INSERT INTO loyalty_rewards (restaurant_id, name, description, points_required, reward_type, reward_value)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
          [
            ctx.restaurantId,
            body.name.trim(),
            body.description?.trim() || null,
            body.pointsRequired,
            body.rewardType,
            body.rewardValue,
          ]
        );
        return { reward };
      }

      if (body.action === 'toggle_reward') {
        await db.query(
          `UPDATE loyalty_rewards SET is_active = $1 WHERE restaurant_id = $2 AND id = $3`,
          [body.isActive, ctx.restaurantId, body.rewardId]
        );
        return { ok: true };
      }

      if (body.action === 'adjust_points') {
        const { rows: dup } = await db.query(
          `SELECT id FROM loyalty_transactions WHERE restaurant_id = $1 AND idempotency_key = $2 LIMIT 1`,
          [ctx.restaurantId, `adjust:${body.idempotencyKey}`]
        );
        if (dup.length > 0) return { deduplicated: true };

        const acc = await getOrCreateLoyaltyAccount(db, ctx.restaurantId, body.customerId);
        const { rows: [locked] } = await db.query<{ points_balance: number }>(
          `SELECT points_balance FROM loyalty_accounts WHERE restaurant_id = $1 AND id = $2 FOR UPDATE`,
          [ctx.restaurantId, acc.id]
        );
        const nextBal = locked.points_balance + body.pointsDelta;
        if (nextBal < 0) {
          throw new DomainError('Adjustment would cause negative points balance.', 400, 'NEGATIVE_POINTS');
        }
        await db.query(
          `UPDATE loyalty_accounts
           SET points_balance = $1,
               lifetime_points = lifetime_points + GREATEST(0, $2),
               updated_at = NOW()
           WHERE id = $3`,
          [nextBal, body.pointsDelta, acc.id]
        );
        await recalculateRestaurantLoyaltyTiers(db, ctx.restaurantId);
        await db.query(
          `INSERT INTO loyalty_transactions (
             restaurant_id, loyalty_account_id, tx_type, points_delta, remaining_points, idempotency_key, note
           ) VALUES ($1, $2, 'adjust', $3, GREATEST(0, $3), $4, $5)`,
          [ctx.restaurantId, acc.id, body.pointsDelta, `adjust:${body.idempotencyKey}`, body.note.trim()]
        );
        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'loyalty.points_adjusted',
          entityType: 'loyalty_accounts',
          entityId: acc.id,
          reason: body.note.trim(),
          afterData: { pointsDelta: body.pointsDelta, nextBalance: nextBal },
        });
        return { nextBalance: nextBal };
      }

      // run_expiry
      const { rows: accounts } = await db.query<{ id: string }>(
        `SELECT id FROM loyalty_accounts WHERE restaurant_id = $1`,
        [ctx.restaurantId]
      );
      let totalExpired = 0;
      for (const a of accounts) {
        const res = await expireOverduePointsForAccount(db, {
          restaurantId: ctx.restaurantId,
          loyaltyAccountId: a.id,
        });
        totalExpired += res.expiredPoints;
      }
      return { totalExpired };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
