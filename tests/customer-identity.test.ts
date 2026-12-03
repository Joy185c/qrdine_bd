import crypto from 'crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withTenantContext } from '@/lib/db';
import {
  ensureTenantCustomerProfile,
  getCustomerVerifiedStatus,
  updateCustomerMarketingConsent,
} from '@/lib/customers/identity';
import { placeOrderInTenant } from '@/lib/orders/engine';
import { isEmailSuppressed } from '@/lib/email/queue';
import { triggerSeatBookingConfirmedEmail } from '@/lib/email/rules';

describe('Phase 11: Customer Identity, Verified Customer, Profiles, Consent & RLS', () => {
  let dhakaId = '';
  let aromaId = '';
  let dhakaItemId = '';
  let verifiedUserId = '';
  let unverifiedUserId = '';

  beforeAll(async () => {
    await ensureBootstrapped();
    const { rows: rests } = await rawQuery<{ id: string; slug: string }>(
      `SELECT id, slug FROM restaurants WHERE slug IN ('demo-bistro', 'cafe-aroma')`
    );
    dhakaId = rests.find((r) => r.slug === 'demo-bistro')!.id;
    aromaId = rests.find((r) => r.slug === 'cafe-aroma')!.id;

    await withTenantContext(dhakaId, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM menu_items WHERE restaurant_id = $1 AND availability_status = 'in_stock' AND is_published = TRUE LIMIT 1`,
        [dhakaId]
      );
      dhakaItemId = rows[0].id;
    });

    const vEmail = `p11-ver-${Date.now()}@example.com`;
    const uEmail = `p11-unv-${Date.now()}@example.com`;
    const vPhone = `017${Math.floor(10000000 + Math.random() * 89999999)}`;
    const uPhone = `019${Math.floor(10000000 + Math.random() * 89999999)}`;

    const { rows: [vu] } = await rawQuery<{ id: string }>(
      `INSERT INTO users (email, phone, is_active, email_verified_at) VALUES ($1, $2, TRUE, NOW()) RETURNING id`,
      [vEmail, vPhone]
    );
    verifiedUserId = vu.id;
    await rawQuery(`INSERT INTO user_profiles (user_id, full_name) VALUES ($1, 'Phase11 Verified')`, [verifiedUserId]);

    const { rows: [uu] } = await rawQuery<{ id: string }>(
      `INSERT INTO users (email, phone, is_active, email_verified_at) VALUES ($1, $2, TRUE, NULL) RETURNING id`,
      [uEmail, uPhone]
    );
    unverifiedUserId = uu.id;
    await rawQuery(`INSERT INTO user_profiles (user_id, full_name) VALUES ($1, 'Phase11 Unverified')`, [unverifiedUserId]);
  });

  it('computes backend-authoritative verified customer status', async () => {
    await withTenantContext(dhakaId, async (db) => {
      const vStatus = await getCustomerVerifiedStatus(db, verifiedUserId);
      expect(vStatus?.isVerifiedCustomer).toBe(true);

      const uStatus = await getCustomerVerifiedStatus(db, unverifiedUserId);
      expect(uStatus?.isVerifiedCustomer).toBe(false);
    });
  });

  it('creates tenant-isolated customer profiles and enforces RLS on customer_consent_audit', async () => {
    let custId = '';
    await withTenantContext(dhakaId, async (db) => {
      const res = await ensureTenantCustomerProfile(db, {
        restaurantId: dhakaId,
        userId: verifiedUserId,
      });
      custId = res.customerId;
      expect(custId).toBeTruthy();

      await updateCustomerMarketingConsent(db, {
        restaurantId: dhakaId,
        userId: verifiedUserId,
        optIn: true,
        source: 'vitest',
      });
    });

    await withTenantContext(aromaId, async (db) => {
      const { rows: cRows } = await db.query(`SELECT id FROM customers WHERE id = $1`, [custId]);
      expect(cRows.length).toBe(0);

      const { rows: aRows } = await db.query(
        `SELECT id FROM customer_consent_audit WHERE restaurant_id = $1`,
        [dhakaId]
      );
      expect(aRows.length).toBe(0);
    });
  });

  it('synchronizes marketing opt-in/opt-out with Email Center suppressions', async () => {
    await withTenantContext(dhakaId, async (db) => {
      const status = await getCustomerVerifiedStatus(db, verifiedUserId);
      const email = status!.email!;

      // Opt out -> must suppress
      await updateCustomerMarketingConsent(db, {
        restaurantId: dhakaId,
        userId: verifiedUserId,
        optIn: false,
        source: 'vitest',
      });
      expect(await isEmailSuppressed(db, dhakaId, email)).toBe('unsubscribed');

      // Opt back in -> must clear unsubscribe suppression
      await updateCustomerMarketingConsent(db, {
        restaurantId: dhakaId,
        userId: verifiedUserId,
        optIn: true,
        source: 'vitest',
      });
      expect(await isEmailSuppressed(db, dhakaId, email)).toBeNull();
    });
  });

  it('auto-links registered customer orders while keeping guest ordering functional', async () => {
    // 1. Registered customer order
    const regOrder = await placeOrderInTenant({
      restaurantId: dhakaId,
      orderSource: 'takeaway',
      paymentMethod: 'cash',
      customerUserId: verifiedUserId,
      customerName: 'Phase11 Verified',
      idempotencyKey: `p11-reg-${crypto.randomUUID()}`,
      items: [{ menuItemId: dhakaItemId, quantity: 1, addonIds: [] }],
    });

    await withTenantContext(dhakaId, async (db) => {
      const { rows: links } = await db.query(
        `SELECT customer_id FROM customer_order_links WHERE order_id = $1`,
        [regOrder.orderId]
      );
      expect(links.length).toBe(1);
    });

    // 2. Guest order (no registration required)
    const guestOrder = await placeOrderInTenant({
      restaurantId: dhakaId,
      orderSource: 'takeaway',
      paymentMethod: 'cash',
      customerUserId: null,
      customerName: 'Walk-in Guest',
      idempotencyKey: `p11-guest-${crypto.randomUUID()}`,
      items: [{ menuItemId: dhakaItemId, quantity: 1, addonIds: [] }],
    });
    expect(guestOrder.orderId).toBeTruthy();
  });

  it('rejects phone-only reservation matching, preserves global bounce suppression, and invalidates deactivated customers', async () => {
    await withTenantContext(dhakaId, async (db) => {
      const status = await getCustomerVerifiedStatus(db, verifiedUserId);
      const phone = status!.phone!;
      const email = status!.email!;

      // 1. Phone-only guest reservation must NOT match verified customer
      const { rows: [phoneOnlyRsv] } = await db.query<{ id: string }>(
        `INSERT INTO reservations (restaurant_id, customer_name, customer_phone, party_size, reserved_for, status)
         VALUES ($1, 'Spoofed Phone', $2, 2, NOW() + INTERVAL '3 hours', 'confirmed') RETURNING id`,
        [dhakaId, phone]
      );
      const rsvRes = await triggerSeatBookingConfirmedEmail(db, {
        restaurantId: dhakaId,
        reservationId: phoneOnlyRsv.id,
      });
      expect(rsvRes.triggered).toBe(false);

      // 2. Global bounced suppression must NOT be cleared by tenant marketing opt-in
      await db.query(
        `INSERT INTO email_suppressions (restaurant_id, email, reason, scope)
         VALUES ($1, $2, 'bounced', 'global')
         ON CONFLICT (COALESCE(restaurant_id, '00000000-0000-0000-0000-000000000000'::uuid), LOWER(email), reason) DO NOTHING`,
        [dhakaId, email]
      );
      await updateCustomerMarketingConsent(db, {
        restaurantId: dhakaId,
        userId: verifiedUserId,
        optIn: true,
        source: 'vitest',
      });
      expect(await isEmailSuppressed(db, dhakaId, email)).toBe('bounced');

      // 3. Soft account deactivation must immediately revoke verified customer status
      await db.query(`UPDATE users SET is_active = FALSE WHERE id = $1`, [verifiedUserId]);
      const afterDeactivate = await getCustomerVerifiedStatus(db, verifiedUserId);
      expect(afterDeactivate?.isVerifiedCustomer).toBe(false);
    });
  });
});
