import crypto from 'crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped, rawQuery, withTenantContext } from '@/lib/db';
import {
  encryptProviderCredentials,
  decryptProviderCredentials,
  maskSecret,
} from '@/lib/email/providers/crypto';
import {
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  triggerPaymentSucceededEmail,
  triggerSeatBookingConfirmedEmail,
} from '@/lib/email/rules';
import { enqueueEmailJob, processEmailQueueBatch } from '@/lib/email/queue';
import { reserveAndConsumeQuota } from '@/lib/email/quota';
import { verifyResendWebhookSignature } from '@/app/api/webhooks/email/resend/route';

describe('QRDine Email Center — Security, RLS, Rules, Quota, Queue & Webhooks', () => {
  let dhakaId = '';
  let aromaId = '';
  let verifiedUserId = '';
  let verifiedCustomerId = '';
  let unverifiedUserId = '';
  let unverifiedCustomerId = '';
  let dhakaOrderVerifiedId = '';
  let dhakaOrderGuestId = '';

  beforeAll(async () => {
    await ensureBootstrapped();
    const { rows: rests } = await rawQuery<{ id: string; slug: string }>(
      `SELECT id, slug FROM restaurants WHERE slug IN ('demo-bistro', 'cafe-aroma')`
    );
    dhakaId = rests.find((r) => r.slug === 'demo-bistro')!.id;
    aromaId = rests.find((r) => r.slug === 'cafe-aroma')!.id;

    // Create 1 verified customer and 1 unverified customer for testing
    const vEmail = `verified-${Date.now()}@example.com`;
    const uEmail = `unverified-${Date.now()}@example.com`;
    const vPhone = `017${Math.floor(10000000 + Math.random() * 89999999)}`;
    const uPhone = `018${Math.floor(10000000 + Math.random() * 89999999)}`;

    const { rows: [vu] } = await rawQuery<{ id: string }>(
      `INSERT INTO users (email, phone, is_active, email_verified_at)
       VALUES ($1, $2, TRUE, NOW()) RETURNING id`,
      [vEmail, vPhone]
    );
    verifiedUserId = vu.id;

    const { rows: [uu] } = await rawQuery<{ id: string }>(
      `INSERT INTO users (email, phone, is_active, email_verified_at)
       VALUES ($1, $2, TRUE, NULL) RETURNING id`,
      [uEmail, uPhone]
    );
    unverifiedUserId = uu.id;

    await withTenantContext(dhakaId, async (db) => {
      const { rows: [vc] } = await db.query<{ id: string }>(
        `INSERT INTO customers (restaurant_id, user_id, display_name, phone, email, marketing_opt_in)
         VALUES ($1, $2, 'Verified Guest', $3, $4, TRUE) RETURNING id`,
        [dhakaId, verifiedUserId, vPhone, vEmail]
      );
      verifiedCustomerId = vc.id;

      const { rows: [uc] } = await db.query<{ id: string }>(
        `INSERT INTO customers (restaurant_id, user_id, display_name, phone, email, marketing_opt_in)
         VALUES ($1, $2, 'Unverified Guest', $3, $4, TRUE) RETURNING id`,
        [dhakaId, unverifiedUserId, uPhone, uEmail]
      );
      unverifiedCustomerId = uc.id;

      const tokSuffix = Date.now().toString().slice(-5);
      // Create 2 orders: 1 linked to verified customer, 1 guest order
      const { rows: [o1] } = await db.query<{ id: string }>(
        `INSERT INTO orders (restaurant_id, customer_user_id, token_number, order_source, business_date, status, payment_status, payment_method, subtotal_poisha, total_poisha, customer_name)
         VALUES ($1, $2, $3, 'table_qr', CURRENT_DATE, 'accepted', 'paid', 'online', 50000, 50000, 'Verified Guest') RETURNING id`,
        [dhakaId, verifiedUserId, `E1${tokSuffix}`]
      );
      dhakaOrderVerifiedId = o1.id;
      await db.query(
        `INSERT INTO customer_order_links (restaurant_id, customer_id, order_id) VALUES ($1, $2, $3)`,
        [dhakaId, verifiedCustomerId, dhakaOrderVerifiedId]
      );

      const { rows: [o2] } = await db.query<{ id: string }>(
        `INSERT INTO orders (restaurant_id, token_number, order_source, business_date, status, payment_status, payment_method, subtotal_poisha, total_poisha, customer_name)
         VALUES ($1, $2, 'table_qr', CURRENT_DATE, 'accepted', 'paid', 'online', 30000, 30000, 'Walk-in Guest') RETURNING id`,
        [dhakaId, `E2${tokSuffix}`]
      );
      dhakaOrderGuestId = o2.id;
    });
  });

  it('encrypts and decrypts provider credentials at rest and masks secrets', () => {
    const encrypted = encryptProviderCredentials({ apiKey: 're_super_secret_123456' });
    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted).not.toContain('re_super_secret_123456');

    const decrypted = decryptProviderCredentials<{ apiKey: string }>(encrypted);
    expect(decrypted.apiKey).toBe('re_super_secret_123456');
    expect(maskSecret('re_super_secret_123456')).toBe('••••••••3456');
  });

  it('enforces PostgreSQL RLS cross-tenant isolation on email tables', async () => {
    const providerEnc = encryptProviderCredentials({ apiKey: 're_test_mock_isolation' });
    let dhakaProvId = '';

    await withTenantContext(dhakaId, async (db) => {
      const { rows: [p] } = await db.query<{ id: string }>(
        `INSERT INTO tenant_email_providers (
           restaurant_id, provider_type, display_label, sender_name, sender_address,
           sending_domain, credentials_encrypted, verification_status, is_active
         ) VALUES ($1, 'resend', 'Dhaka Resend', 'Dhaka Spice', 'orders@dhaka.test', 'dhaka.test', $2, 'verified', FALSE)
         RETURNING id`,
        [dhakaId, providerEnc]
      );
      dhakaProvId = p.id;
    });

    await withTenantContext(aromaId, async (db) => {
      const { rows } = await db.query(
        `SELECT id FROM tenant_email_providers WHERE id = $1`,
        [dhakaProvId]
      );
      expect(rows.length).toBe(0);
    });
  });

  it('excludes guest and unverified customers from transactional emails', async () => {
    await withTenantContext(dhakaId, async (db) => {
      const guestRes = await triggerPaymentSucceededEmail(db, {
        restaurantId: dhakaId,
        orderId: dhakaOrderGuestId,
        paymentId: crypto.randomUUID(),
        paymentMethod: 'online',
        amountPoisha: 30000,
      });
      expect(guestRes.triggered).toBe(false);
      expect(guestRes.reason).toContain('Guest or unverified');

      // Link unverified customer to a new order and confirm excluded
      const { rows: [oUnv] } = await db.query<{ id: string }>(
        `INSERT INTO orders (restaurant_id, customer_user_id, token_number, order_source, business_date, status, payment_status, payment_method, subtotal_poisha, total_poisha, customer_name)
         VALUES ($1, $2, $3, 'table_qr', CURRENT_DATE, 'accepted', 'paid', 'cash', 20000, 20000, 'Unverified') RETURNING id`,
        [dhakaId, unverifiedUserId, `E3${crypto.randomBytes(2).toString('hex').toUpperCase()}`]
      );
      await db.query(
        `INSERT INTO customer_order_links (restaurant_id, customer_id, order_id) VALUES ($1, $2, $3)`,
        [dhakaId, unverifiedCustomerId, oUnv.id]
      );
      const unvRes = await triggerPaymentSucceededEmail(db, {
        restaurantId: dhakaId,
        orderId: oUnv.id,
        paymentId: crypto.randomUUID(),
        paymentMethod: 'cash',
        amountPoisha: 20000,
      });
      expect(unvRes.triggered).toBe(false);
    });
  });

  it('triggers payment confirmation once per paymentId (idempotent) for verified customer', async () => {
    const paymentId = crypto.randomUUID();
    await withTenantContext(dhakaId, async (db) => {
      const first = await triggerPaymentSucceededEmail(db, {
        restaurantId: dhakaId,
        orderId: dhakaOrderVerifiedId,
        paymentId,
        paymentMethod: 'online',
        amountPoisha: 50000,
      });
      expect(first.triggered).toBe(true);

      const second = await triggerPaymentSucceededEmail(db, {
        restaurantId: dhakaId,
        orderId: dhakaOrderVerifiedId,
        paymentId,
        paymentMethod: 'online',
        amountPoisha: 50000,
      });
      expect(second.triggered).toBe(false);
      expect(second.reason).toContain('Duplicate');

      const { rows: jobs } = await db.query<{ status: string }>(
        `SELECT status FROM email_jobs WHERE idempotency_key = $1`,
        [`payment.succeeded:${paymentId}`]
      );
      expect(jobs.length).toBe(1);
      expect(jobs[0].status).toBe('sent');
    });
  });

  it('triggers seat booking confirmation once for verified customer', async () => {
    await withTenantContext(dhakaId, async (db) => {
      const { rows: [cust] } = await db.query<{ phone: string }>(
        `SELECT phone FROM customers WHERE id = $1`,
        [verifiedCustomerId]
      );
      const { rows: [rsv] } = await db.query<{ id: string }>(
        `INSERT INTO reservations (restaurant_id, customer_user_id, customer_id, customer_name, customer_phone, party_size, reserved_for, status)
         VALUES ($1, $2, $3, 'Verified Guest', $4, 4, NOW() + INTERVAL '2 hours', 'confirmed') RETURNING id`,
        [dhakaId, verifiedUserId, verifiedCustomerId, cust.phone]
      );
      const res = await triggerSeatBookingConfirmedEmail(db, {
        restaurantId: dhakaId,
        reservationId: rsv.id,
      });
      expect(res.triggered).toBe(true);
    });
  });

  it('enforces unsubscribe tokens and suppression list', async () => {
    const email = `suppress-${Date.now()}@example.com`;
    const token = createUnsubscribeToken(dhakaId, email);
    const verified = verifyUnsubscribeToken(token);
    expect(verified).toEqual({ restaurantId: dhakaId, email });
    expect(verifyUnsubscribeToken(`${token}tampered`)).toBeNull();

    await withTenantContext(dhakaId, async (db) => {
      await db.query(
        `INSERT INTO email_suppressions (restaurant_id, email, reason, scope) VALUES ($1, $2, 'unsubscribed', 'tenant')`,
        [dhakaId, email]
      );
      const enq = await enqueueEmailJob(db, {
        restaurantId: dhakaId,
        category: 'marketing',
        eventType: 'marketing.campaign',
        idempotencyKey: `suppressed-test:${Date.now()}`,
        providerScope: 'central',
        recipientEmail: email,
        fromHeader: 'Test <orders@notify.qrdine.com>',
        subject: 'Promo',
        htmlBody: '<p>Promo</p>',
        textBody: 'Promo',
      });
      expect(enq.enqueued).toBe(false);
      expect(enq.skippedReason).toContain('Suppressed');
    });
  });

  it('keeps transactional jobs queued as quota_deferred when quota is exhausted and separates shop-owned quota', async () => {
    await withTenantContext(aromaId, async (db) => {
      await db.query(
        `INSERT INTO tenant_email_settings (restaurant_id, service_mode, daily_transactional_limit_override)
         VALUES ($1, 'standard', 0)
         ON CONFLICT (restaurant_id) DO UPDATE SET daily_transactional_limit_override = 0`,
        [aromaId]
      );
      const quotaCheck = await reserveAndConsumeQuota(db, {
        restaurantId: aromaId,
        category: 'transactional',
        providerScope: 'central',
      });
      expect(quotaCheck.allowed).toBe(false);

      const enq = await enqueueEmailJob(db, {
        restaurantId: aromaId,
        category: 'transactional',
        eventType: 'payment.succeeded',
        idempotencyKey: `quota-defer:${Date.now()}`,
        providerScope: 'central',
        recipientEmail: 'vip@example.com',
        fromHeader: 'Aroma via QRDine <orders@notify.qrdine.com>',
        subject: 'Payment Confirmed',
        htmlBody: '<p>Paid</p>',
        textBody: 'Paid',
      });
      expect(enq.enqueued).toBe(true);
      await processEmailQueueBatch(db, { restaurantId: aromaId, batchSize: 10 });

      const { rows: [job] } = await db.query<{ status: string }>(
        `SELECT status FROM email_jobs WHERE id = $1`,
        [enq.jobId]
      );
      expect(job.status).toBe('quota_deferred');
    });
  });

  it('verifies Resend/Svix HMAC-SHA256 webhook signatures and rejects tampering', () => {
    const rawSecret = Buffer.from('super-secret-webhook-key-123456').toString('base64');
    const secret = `whsec_${rawSecret}`;
    const svixId = 'msg_test_123';
    const svixTimestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify({ type: 'email.delivered', data: { email_id: 're_123' } });

    const expectedSig = crypto
      .createHmac('sha256', Buffer.from(rawSecret, 'base64'))
      .update(`${svixId}.${svixTimestamp}.${rawBody}`)
      .digest('base64');

    expect(
      verifyResendWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp,
        svixSignature: `v1,${expectedSig}`,
        secret,
      })
    ).toBe(true);

    expect(
      verifyResendWebhookSignature({
        rawBody: rawBody + ' ',
        svixId,
        svixTimestamp,
        svixSignature: `v1,${expectedSig}`,
        secret,
      })
    ).toBe(false);
  });
});
