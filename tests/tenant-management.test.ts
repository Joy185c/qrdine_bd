import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withPlatformContext, withTenantContext } from '@/lib/db';
import { assertBranchLimit } from '@/lib/entitlements';
import crypto from 'crypto';

describe('Phase 3: Tenant & Branch Management + Entitlements', () => {
  let dhakaId = '';
  let aromaId = '';

  beforeAll(async () => {
    await ensureBootstrapped();
    const { rows } = await rawQuery<{ id: string; slug: string }>(
      `SELECT id, slug FROM restaurants WHERE slug IN ('demo-bistro', 'cafe-aroma')`
    );
    dhakaId = rows.find((r) => r.slug === 'demo-bistro')!.id;
    aromaId = rows.find((r) => r.slug === 'cafe-aroma')!.id;
  });

  it('seeds a main branch for existing restaurants and isolates branches via RLS', async () => {
    await withTenantContext(dhakaId, async (db) => {
      const { rows } = await db.query<{ code: string; is_main: boolean; restaurant_id: string }>(
        `SELECT code, is_main, restaurant_id FROM restaurant_branches`
      );
      expect(rows.length).toBeGreaterThanOrEqual(1);
      expect(rows.every((r) => r.restaurant_id === dhakaId)).toBe(true);
      expect(rows.some((r) => r.is_main)).toBe(true);

      // Cannot read or insert Aroma branch inside Dhaka context
      const { rows: crossRows } = await db.query(
        `SELECT id FROM restaurant_branches WHERE restaurant_id = $1`,
        [aromaId]
      );
      expect(crossRows.length).toBe(0);
      await expect(
        db.query(
          `INSERT INTO restaurant_branches (restaurant_id, code, name) VALUES ($1, 'HACK', 'Hack Branch')`,
          [aromaId]
        )
      ).rejects.toThrow();
    });
  });

  it('enforces max_branches entitlement per plan', async () => {
    // Aroma is on Starter (max_branches = 1) and already has 1 main branch
    await withTenantContext(aromaId, async (db) => {
      await expect(assertBranchLimit(db, aromaId)).rejects.toThrow(/active branch/i);
    });

    // Dhaka Spice House is on Pro (max_branches = 10) -> allows adding a branch
    const branchCode = `BR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    await withTenantContext(dhakaId, async (db) => {
      await expect(assertBranchLimit(db, dhakaId)).resolves.toBeUndefined();
      const { rows: [created] } = await db.query<{ id: string }>(
        `INSERT INTO restaurant_branches (restaurant_id, code, name, city, is_main, is_active)
         VALUES ($1, $2, 'Banani Express', 'Dhaka', FALSE, TRUE) RETURNING id`,
        [dhakaId, branchCode]
      );
      expect(created.id).toBeTruthy();
      await db.query(`DELETE FROM restaurant_branches WHERE id = $1`, [created.id]);
    });
  });

  it('reads complete tenant overview data under Super Admin platform context', async () => {
    await withPlatformContext(async (db) => {
      const { rows: restRows } = await db.query<{ id: string; owner_user_id: string }>(
        `SELECT id, owner_user_id FROM restaurants WHERE id = $1`,
        [dhakaId]
      );
      expect(restRows.length).toBe(1);
      expect(restRows[0].owner_user_id).toBeTruthy();

      const { rows: staffRows } = await db.query<{ role_code: string }>(
        `SELECT role_code FROM restaurant_memberships WHERE restaurant_id = $1`,
        [dhakaId]
      );
      expect(staffRows.some((s) => s.role_code === 'owner')).toBe(true);
    });
  });
});
