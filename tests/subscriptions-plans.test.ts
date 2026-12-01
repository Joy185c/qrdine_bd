import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withPlatformContext, withTenantContext } from '@/lib/db';
import { assertPlanActive, fetchTenantEntitlements } from '@/lib/entitlements';
import crypto from 'crypto';

describe('Phase 4: Subscription & Plan Management', () => {
  let aromaId = '';

  beforeAll(async () => {
    await ensureBootstrapped();
    const { rows } = await rawQuery<{ id: string }>(
      `SELECT id FROM restaurants WHERE slug = 'cafe-aroma' LIMIT 1`
    );
    aromaId = rows[0].id;
  });

  it('creates and updates a subscription plan with versioned entitlements', async () => {
    const code = `custom-${crypto.randomBytes(3).toString('hex')}`;
    await withPlatformContext(async (db) => {
      const { rows: [plan] } = await db.query<{ id: string }>(
        `INSERT INTO subscription_plans (code, name, monthly_price_poisha, yearly_price_poisha, trial_days, sort_order)
         VALUES ($1, 'Custom Boutique', 299900, 2999000, 14, 99) RETURNING id`,
        [code]
      );
      const { rows: [pv] } = await db.query<{ id: string }>(
        `INSERT INTO plan_versions (plan_id, version_number, monthly_price_poisha, yearly_price_poisha, is_current)
         VALUES ($1, 1, 299900, 2999000, TRUE) RETURNING id`,
        [plan.id]
      );
      await db.query(
        `INSERT INTO plan_entitlements (plan_version_id, max_tables, max_branches, max_staff, max_menu_items, monthly_order_limit)
         VALUES ($1, 25, 3, 15, 200, 5000)`,
        [pv.id]
      );

      await db.query(`UPDATE plan_entitlements SET max_branches = 5 WHERE plan_version_id = $1`, [pv.id]);
      const { rows: [ent] } = await db.query<{ max_branches: number }>(
        `SELECT max_branches FROM plan_entitlements WHERE plan_version_id = $1`,
        [pv.id]
      );
      expect(ent.max_branches).toBe(5);

      await db.query(`DELETE FROM subscription_plans WHERE id = $1`, [plan.id]);
    });
  });

  it('enforces grace period vs cancelled/expired subscription lifecycle', async () => {
    let subId = '';
    let origStatus = '';
    let origPeriodEnd = '';
    let origGrace: string | null = null;

    await withPlatformContext(async (db) => {
      const { rows: [sub] } = await db.query<{
        id: string;
        status: string;
        current_period_end: string;
        grace_ends_at: string | null;
      }>(
        `SELECT id, status, current_period_end::text, grace_ends_at::text
         FROM subscriptions WHERE restaurant_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [aromaId]
      );
      subId = sub.id;
      origStatus = sub.status;
      origPeriodEnd = sub.current_period_end;
      origGrace = sub.grace_ends_at;

      // Active grace window remains usable
      await db.query(
        `UPDATE subscriptions SET status = 'grace', current_period_end = NOW() - INTERVAL '1 day', grace_ends_at = NOW() + INTERVAL '3 days' WHERE id = $1`,
        [subId]
      );
    });

    try {
      await withTenantContext(aromaId, async (db) => {
        const ent = await assertPlanActive(db, aromaId);
        expect(ent.status).toBe('grace');
        expect(ent.isUsable).toBe(true);
      });

      // Cancelled subscription blocks plan usage
      await withPlatformContext(async (db) => {
        await db.query(`UPDATE subscriptions SET status = 'cancelled', cancelled_at = NOW() WHERE id = $1`, [subId]);
      });

      await withTenantContext(aromaId, async (db) => {
        const ent = await fetchTenantEntitlements(db, aromaId);
        expect(ent.isUsable).toBe(false);
        await expect(assertPlanActive(db, aromaId)).rejects.toThrow(/cancelled/i);
      });
    } finally {
      await withPlatformContext(async (db) => {
        await db.query(
          `UPDATE subscriptions SET status = $1, current_period_end = $2::timestamptz, grace_ends_at = $3::timestamptz, cancelled_at = NULL WHERE id = $4`,
          [origStatus, origPeriodEnd, origGrace, subId]
        );
      });
    }
  });

  it('creates and redeems a platform promo coupon cleanly', async () => {
    const code = `TESTCP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    await withPlatformContext(async (db) => {
      const { rows: [cp] } = await db.query<{ id: string; redemption_count: number }>(
        `INSERT INTO platform_coupons (code, discount_type, discount_value, max_redemptions)
         VALUES ($1, 'percentage', 25, 5) RETURNING id, redemption_count`,
        [code]
      );
      expect(cp.redemption_count).toBe(0);

      await db.query(`UPDATE platform_coupons SET redemption_count = redemption_count + 1 WHERE id = $1`, [cp.id]);
      const { rows: [updated] } = await db.query<{ redemption_count: number }>(
        `SELECT redemption_count FROM platform_coupons WHERE id = $1`,
        [cp.id]
      );
      expect(updated.redemption_count).toBe(1);

      await db.query(`DELETE FROM platform_coupons WHERE id = $1`, [cp.id]);
    });
  });
});
