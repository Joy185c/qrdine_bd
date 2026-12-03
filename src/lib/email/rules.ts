import crypto from 'crypto';
import type { DbExecutor } from '@/lib/db';
import { env } from '@/lib/env';
import { enqueueEmailJob, processEmailQueueBatch } from './queue';
import { renderPaymentConfirmationEmail, renderSeatBookingConfirmationEmail } from './templates';

export interface SenderIdentityResolution {
  providerScope: 'central' | 'shop_owned';
  tenantProviderId: string | null;
  fromHeader: string;
  replyTo: string | null;
  shopName: string;
  logoUrl: string | null;
  accentColor: string | null;
}

export async function resolveTenantSenderIdentity(
  db: DbExecutor,
  restaurantId: string
): Promise<SenderIdentityResolution> {
  const { rows: [rest] } = await db.query<{
    name: string;
    email: string | null;
    logo_url: string | null;
  }>(`SELECT name, email, logo_url FROM restaurants WHERE id = $1 LIMIT 1`, [restaurantId]);

  const { rows: [rs] } = await db.query<{ accent_color: string | null }>(
    `SELECT accent_color FROM restaurant_settings WHERE restaurant_id = $1 LIMIT 1`,
    [restaurantId]
  );

  const { rows: [tes] } = await db.query<{
    service_mode: 'standard' | 'premium_managed' | 'premium_own_provider';
    sender_display_name: string | null;
    sender_address: string | null;
    reply_to_email: string | null;
    reply_to_verified: boolean;
    brand_accent_color: string | null;
    brand_logo_url: string | null;
  }>(`SELECT * FROM tenant_email_settings WHERE restaurant_id = $1 LIMIT 1`, [restaurantId]);

  const { rows: [plat] } = await db.query<{
    central_sender_address: string;
  }>(`SELECT central_sender_address FROM platform_email_config WHERE id = 'global' LIMIT 1`);

  const shopName = rest?.name ?? 'QRDine Restaurant';
  const logoUrl = tes?.brand_logo_url ?? rest?.logo_url ?? null;
  const accentColor = tes?.brand_accent_color ?? rs?.accent_color ?? null;
  const verifiedReplyTo =
    tes?.reply_to_email && tes.reply_to_verified
      ? tes.reply_to_email
      : rest?.email ?? null;

  // Check if shop has an active verified own provider
  if (tes?.service_mode === 'premium_own_provider') {
    const { rows: [own] } = await db.query<{
      id: string;
      sender_name: string;
      sender_address: string;
      reply_to_email: string | null;
    }>(
      `SELECT id, sender_name, sender_address, reply_to_email
       FROM tenant_email_providers
       WHERE restaurant_id = $1 AND is_active = TRUE AND verification_status = 'verified'
       ORDER BY updated_at DESC LIMIT 1`,
      [restaurantId]
    );
    if (own) {
      return {
        providerScope: 'shop_owned',
        tenantProviderId: own.id,
        fromHeader: `${own.sender_name} <${own.sender_address}>`,
        replyTo: own.reply_to_email ?? verifiedReplyTo,
        shopName,
        logoUrl,
        accentColor,
      };
    }
  }

  const centralAddr = plat?.central_sender_address || 'orders@notify.qrdine.com';
  if (tes?.service_mode === 'premium_managed' && tes.sender_address) {
    const displayName = tes.sender_display_name || shopName;
    return {
      providerScope: 'central',
      tenantProviderId: null,
      fromHeader: `${displayName} <${tes.sender_address}>`,
      replyTo: verifiedReplyTo,
      shopName,
      logoUrl,
      accentColor,
    };
  }

  return {
    providerScope: 'central',
    tenantProviderId: null,
    fromHeader: `${shopName} via QRDine <${centralAddr}>`,
    replyTo: verifiedReplyTo,
    shopName,
    logoUrl,
    accentColor,
  };
}

/**
 * Only registered + active + email-verified customers may receive QRDine emails.
 * Guests and unverified accounts are strictly excluded.
 */
async function resolveEligibleCustomerForOrder(
  db: DbExecutor,
  restaurantId: string,
  orderId: string
): Promise<{ customerId: string | null; email: string; name: string } | null> {
  const { rows } = await db.query<{
    customer_id: string | null;
    user_email: string | null;
    email_verified_at: string | null;
    is_active: boolean;
    display_name: string | null;
  }>(
    `SELECT c.id AS customer_id,
            COALESCE(u.email, u2.email) AS user_email,
            COALESCE(u.email_verified_at, u2.email_verified_at) AS email_verified_at,
            COALESCE(u.is_active, u2.is_active, FALSE) AS is_active,
            COALESCE(up.full_name, up2.full_name, c.display_name, o.customer_name, 'Valued Guest') AS display_name
     FROM orders o
     LEFT JOIN customer_order_links col ON col.order_id = o.id
     LEFT JOIN customers c ON c.id = col.customer_id
     LEFT JOIN users u ON u.id = c.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN users u2 ON u2.id = o.customer_user_id
     LEFT JOIN user_profiles up2 ON up2.user_id = u2.id
     WHERE o.restaurant_id = $1 AND o.id = $2
     LIMIT 1`,
    [restaurantId, orderId]
  );
  const row = rows[0];
  if (!row || !row.user_email || !row.email_verified_at || !row.is_active) {
    return null;
  }
  return {
    customerId: row.customer_id,
    email: row.user_email,
    name: row.display_name || 'Valued Guest',
  };
}

export async function triggerPaymentSucceededEmail(
  db: DbExecutor,
  params: {
    restaurantId: string;
    orderId: string;
    paymentId: string;
    paymentMethod: string;
    amountPoisha: number;
    currency?: string;
    paidAtIso?: string;
  }
): Promise<{ triggered: boolean; reason?: string }> {
  const eligible = await resolveEligibleCustomerForOrder(db, params.restaurantId, params.orderId);
  if (!eligible) {
    return { triggered: false, reason: 'Guest or unverified customer excluded' };
  }

  const { rows: [ord] } = await db.query<{ token_number: string }>(
    `SELECT token_number FROM orders WHERE restaurant_id = $1 AND id = $2 LIMIT 1`,
    [params.restaurantId, params.orderId]
  );
  const { rows: [branch] } = await db.query<{ name: string }>(
    `SELECT name FROM restaurant_branches WHERE restaurant_id = $1 AND is_active = TRUE ORDER BY created_at ASC LIMIT 1`,
    [params.restaurantId]
  );

  const identity = await resolveTenantSenderIdentity(db, params.restaurantId);
  const currency = params.currency || 'BDT';
  const amountFormatted = `৳${(params.amountPoisha / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 })}`;
  const paidAtFormatted = new Date(params.paidAtIso || Date.now()).toLocaleString('en-BD', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const rendered = renderPaymentConfirmationEmail({
    shopName: identity.shopName,
    logoUrl: identity.logoUrl,
    accentColor: identity.accentColor,
    branchName: branch?.name ?? null,
    customerName: eligible.name,
    orderReference: `#${ord?.token_number ?? params.orderId.slice(0, 8).toUpperCase()}`,
    amountFormatted,
    currency,
    paymentMethod: params.paymentMethod.toUpperCase(),
    paidAtFormatted,
    statusLabel: 'Paid & Confirmed',
  });

  const enq = await enqueueEmailJob(db, {
    restaurantId: params.restaurantId,
    category: 'transactional',
    eventType: 'payment.succeeded',
    idempotencyKey: `payment.succeeded:${params.paymentId}`,
    providerScope: identity.providerScope,
    tenantProviderId: identity.tenantProviderId,
    customerId: eligible.customerId,
    recipientEmail: eligible.email,
    fromHeader: identity.fromHeader,
    replyTo: identity.replyTo,
    subject: rendered.subject,
    htmlBody: rendered.html,
    textBody: rendered.text,
    payloadMeta: { orderId: params.orderId, paymentId: params.paymentId },
  });

  if (!enq.enqueued) {
    return { triggered: false, reason: enq.skippedReason };
  }

  await processEmailQueueBatch(db, { restaurantId: params.restaurantId, batchSize: 5 });
  return { triggered: true };
}

export async function triggerSeatBookingConfirmedEmail(
  db: DbExecutor,
  params: {
    restaurantId: string;
    reservationId: string;
  }
): Promise<{ triggered: boolean; reason?: string }> {
  const { rows: [rsv] } = await db.query<{
    id: string;
    customer_user_id: string | null;
    customer_id: string | null;
    customer_name: string;
    customer_phone: string;
    party_size: number;
    reserved_for: string;
    status: string;
    table_number: string | null;
    table_name: string | null;
  }>(
    `SELECT r.id, r.customer_user_id, r.customer_id, r.customer_name, r.customer_phone,
            r.party_size, r.reserved_for, r.status, t.table_number, t.display_name AS table_name
     FROM reservations r
     LEFT JOIN restaurant_tables t ON t.id = r.table_id
     WHERE r.restaurant_id = $1 AND r.id = $2 LIMIT 1`,
    [params.restaurantId, params.reservationId]
  );

  if (!rsv || rsv.status !== 'confirmed') {
    return { triggered: false, reason: 'Reservation is not in confirmed state' };
  }

  // Resolve only via independently verified customer_user_id or linked customer_id;
  // never match by phone number alone to prevent spoofing/identity leakage.
  if (!rsv.customer_user_id && !rsv.customer_id) {
    return { triggered: false, reason: 'Guest or unlinked reservation excluded (no phone-only matching)' };
  }

  const { rows: [cust] } = await db.query<{
    customer_id: string | null;
    email: string;
    display_name: string | null;
  }>(
    rsv.customer_user_id
      ? `SELECT $2::uuid AS customer_id, u.email, COALESCE(up.full_name, $3) AS display_name
         FROM users u
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE u.id = $1
           AND u.is_active = TRUE
           AND u.email IS NOT NULL
           AND u.email_verified_at IS NOT NULL
         LIMIT 1`
      : `SELECT c.id AS customer_id, u.email, COALESCE(up.full_name, c.display_name) AS display_name
         FROM customers c
         JOIN users u ON u.id = c.user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE c.restaurant_id = $1
           AND c.id = $2
           AND u.is_active = TRUE
           AND u.email IS NOT NULL
           AND u.email_verified_at IS NOT NULL
         LIMIT 1`,
    rsv.customer_user_id
      ? [rsv.customer_user_id, rsv.customer_id, rsv.customer_name]
      : [params.restaurantId, rsv.customer_id]
  );

  if (!cust) {
    return { triggered: false, reason: 'Guest or unverified customer excluded' };
  }

  const identity = await resolveTenantSenderIdentity(db, params.restaurantId);
  const bookingDateTimeFormatted = new Date(rsv.reserved_for).toLocaleString('en-BD', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const tableDetails = rsv.table_number
    ? `Table ${rsv.table_number}${rsv.table_name ? ` (${rsv.table_name})` : ''}`
    : null;

  const rendered = renderSeatBookingConfirmationEmail({
    shopName: identity.shopName,
    logoUrl: identity.logoUrl,
    accentColor: identity.accentColor,
    customerName: cust.display_name || rsv.customer_name,
    bookingReference: `BK-${rsv.id.slice(0, 8).toUpperCase()}`,
    bookingDateTimeFormatted,
    partySize: rsv.party_size,
    tableDetails,
    statusLabel: 'Confirmed',
  });

  const enq = await enqueueEmailJob(db, {
    restaurantId: params.restaurantId,
    category: 'transactional',
    eventType: 'seat_booking.confirmed',
    idempotencyKey: `seat_booking.confirmed:${rsv.id}`,
    providerScope: identity.providerScope,
    tenantProviderId: identity.tenantProviderId,
    customerId: cust.customer_id,
    recipientEmail: cust.email,
    fromHeader: identity.fromHeader,
    replyTo: identity.replyTo,
    subject: rendered.subject,
    htmlBody: rendered.html,
    textBody: rendered.text,
    payloadMeta: { reservationId: rsv.id },
  });

  if (!enq.enqueued) {
    return { triggered: false, reason: enq.skippedReason };
  }

  await processEmailQueueBatch(db, { restaurantId: params.restaurantId, batchSize: 5 });
  return { triggered: true };
}

export function createUnsubscribeToken(restaurantId: string, email: string): string {
  const cleanEmail = email.trim().toLowerCase();
  const payload = Buffer.from(JSON.stringify({ r: restaurantId, e: cleanEmail }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', env.orderTokenSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyUnsubscribeToken(token: string): { restaurantId: string; email: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', env.orderTokenSecret).update(payload).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expected, 'utf8'))) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { r?: string; e?: string };
    if (!decoded.r || !decoded.e) return null;
    return { restaurantId: decoded.r, email: decoded.e.trim().toLowerCase() };
  } catch {
    return null;
  }
}
