import crypto from 'crypto';
import { env } from '@/lib/env';
import { DbExecutor, withTenantContext } from '@/lib/db';
import { DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';
import { getBusinessDate } from '@/lib/utils';
import { realtimeBus } from '@/lib/realtime/bus';
import { triggerPaymentSucceededEmail } from '@/lib/email/rules';
import { earnLoyaltyPointsForOrder } from '@/lib/loyalty/engine';

export interface GatewaySessionRequest {
  restaurantId: string;
  orderId: string;
  tokenNumber: string;
  amountPoisha: number;
  customerName: string;
  customerPhone: string;
  orderAccessToken: string;
}

export interface GatewaySessionResult {
  provider: 'sslcommerz';
  tranId: string;
  gatewayUrl: string;
  sandboxSimulated: boolean;
}

/**
 * Initiates an SSLCommerz v4 hosted checkout session when credentials are present,
 * or explicitly flags sandbox-checkout mode for staging/local verification without
 * EVER marking an order paid from the redirect alone.
 */
export async function initiateSslcommerzSession(
  db: DbExecutor,
  req: GatewaySessionRequest
): Promise<GatewaySessionResult> {
  const tranId = `QRD-${req.tokenNumber}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const amountBdt = (req.amountPoisha / 100).toFixed(2);

  const { rows: payRows } = await db.query<{ id: string }>(
    `SELECT id FROM payments WHERE restaurant_id = $1 AND order_id = $2 ORDER BY created_at DESC LIMIT 1`,
    [req.restaurantId, req.orderId]
  );
  if (payRows.length === 0) throw new DomainError('Payment record not found', 404, 'PAYMENT_NOT_FOUND');
  const paymentId = payRows[0].id;

  const hasLiveOrSandboxCreds = Boolean(env.sslcommerz.storeId && env.sslcommerz.storePassword);

  if (hasLiveOrSandboxCreds) {
    const endpoint = env.sslcommerz.sandbox
      ? 'https://sandbox.sslcommerz.com/gwprocess/v4/api.php'
      : 'https://securepay.sslcommerz.com/gwprocess/v4/api.php';

    const form = new URLSearchParams({
      store_id: env.sslcommerz.storeId,
      store_passwd: env.sslcommerz.storePassword,
      total_amount: amountBdt,
      currency: 'BDT',
      tran_id: tranId,
      success_url: `${env.appUrl}/api/payments/sslcommerz/callback?status=success&orderId=${req.orderId}&token=${encodeURIComponent(req.orderAccessToken)}`,
      fail_url: `${env.appUrl}/api/payments/sslcommerz/callback?status=fail&orderId=${req.orderId}&token=${encodeURIComponent(req.orderAccessToken)}`,
      cancel_url: `${env.appUrl}/api/payments/sslcommerz/callback?status=cancel&orderId=${req.orderId}&token=${encodeURIComponent(req.orderAccessToken)}`,
      ipn_url: `${env.appUrl}/api/payments/sslcommerz/webhook`,
      product_name: `QR Dine Order #${req.tokenNumber}`,
      product_category: 'Restaurant',
      product_profile: 'general',
      cus_name: req.customerName || 'QR Dine Guest',
      cus_email: 'guest@qrdine.app',
      cus_add1: 'Dhaka',
      cus_city: 'Dhaka',
      cus_country: 'Bangladesh',
      cus_phone: req.customerPhone || '01700000000',
      shipping_method: 'NO',
      value_a: req.restaurantId,
      value_b: req.orderId,
    });

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const json = (await resp.json()) as { status?: string; GatewayPageURL?: string; sessionkey?: string; failedreason?: string };
    if (json.status !== 'SUCCESS' || !json.GatewayPageURL) {
      throw new DomainError(json.failedreason || 'SSLCommerz session creation failed', 502, 'GATEWAY_ERROR');
    }

    await db.query(
      `INSERT INTO payment_transactions (restaurant_id, payment_id, gateway_name, gateway_tran_id, session_key, amount_poisha, status, raw_response)
       VALUES ($1, $2, 'sslcommerz', $3, $4, $5, 'initiated', $6::jsonb)`,
      [req.restaurantId, paymentId, tranId, json.sessionkey ?? null, req.amountPoisha, JSON.stringify(json)]
    );

    return {
      provider: 'sslcommerz',
      tranId,
      gatewayUrl: json.GatewayPageURL,
      sandboxSimulated: false,
    };
  }

  // Sandbox local verification endpoint (still goes through real server-side webhook verification!)
  await db.query(
    `INSERT INTO payment_transactions (restaurant_id, payment_id, gateway_name, gateway_tran_id, session_key, amount_poisha, status)
     VALUES ($1, $2, 'sslcommerz', $3, $4, $5, 'initiated')`,
    [req.restaurantId, paymentId, tranId, `SBX-${tranId}`, req.amountPoisha]
  );

  return {
    provider: 'sslcommerz',
    tranId,
    gatewayUrl: `/checkout/sandbox-gateway?tranId=${encodeURIComponent(tranId)}&restaurantId=${req.restaurantId}&orderId=${req.orderId}&amount=${req.amountPoisha}&accessToken=${encodeURIComponent(req.orderAccessToken)}`,
    sandboxSimulated: true,
  };
}

export async function verifyAndConfirmOnlinePayment(params: {
  restaurantId: string;
  tranId: string;
  valId: string;
  amountPoisha: number;
  currency: string;
  externalEventId: string;
  rawPayload: Record<string, unknown>;
  signatureValid: boolean;
}) {
  return withTenantContext(params.restaurantId, async (db) => {
    // 1. Idempotent webhook deduplication
    const { rows: existingEvent } = await db.query<{ id: string; processing_status: string }>(
      `SELECT id, processing_status FROM payment_webhook_events WHERE provider = 'sslcommerz' AND external_event_id = $1 LIMIT 1`,
      [params.externalEventId]
    );
    if (existingEvent.length > 0 && existingEvent[0].processing_status === 'processed') {
      return { deduplicated: true, status: 'paid' };
    }

    if (!params.signatureValid) {
      await db.query(
        `INSERT INTO payment_webhook_events (restaurant_id, provider, external_event_id, signature_valid, payload, processing_status, error_message)
         VALUES ($1, 'sslcommerz', $2, FALSE, $3::jsonb, 'failed', 'Invalid webhook signature')
         ON CONFLICT (provider, external_event_id) DO NOTHING`,
        [params.restaurantId, params.externalEventId, JSON.stringify(params.rawPayload)]
      );
      throw new DomainError('Invalid webhook signature', 401, 'INVALID_SIGNATURE');
    }

    // 2. Match transaction, amount, and currency server-side
    const { rows: txRows } = await db.query<{
      id: string;
      payment_id: string;
      amount_poisha: string;
      currency: string;
      status: string;
    }>(
      `SELECT id, payment_id, amount_poisha, currency, status
       FROM payment_transactions WHERE restaurant_id = $1 AND gateway_tran_id = $2 FOR UPDATE`,
      [params.restaurantId, params.tranId]
    );
    if (txRows.length === 0) throw new DomainError('Transaction not found', 404, 'TX_NOT_FOUND');
    const tx = txRows[0];

    if (Number(tx.amount_poisha) !== params.amountPoisha || tx.currency !== params.currency) {
      await db.query(
        `UPDATE payments SET needs_reconciliation = TRUE, reconciliation_note = $1, updated_at = NOW() WHERE restaurant_id = $2 AND id = $3`,
        [`Amount/currency mismatch: expected ${tx.amount_poisha} ${tx.currency}, got ${params.amountPoisha} ${params.currency}`, params.restaurantId, tx.payment_id]
      );
      throw new DomainError('Payment amount or currency mismatch flagged for reconciliation', 409, 'AMOUNT_MISMATCH');
    }

    // 3. Mark transaction validated, payment paid, append ledger entry
    await db.query(
      `UPDATE payment_transactions SET status = 'validated', gateway_val_id = $1, verified_at = NOW(), raw_response = $2::jsonb
       WHERE restaurant_id = $3 AND id = $4`,
      [params.valId, JSON.stringify(params.rawPayload), params.restaurantId, tx.id]
    );

    const { rows: [pay] } = await db.query<{ id: string; order_id: string; status: string }>(
      `UPDATE payments SET status = 'paid', paid_at = NOW(), updated_at = NOW()
       WHERE restaurant_id = $1 AND id = $2 RETURNING id, order_id, status`,
      [params.restaurantId, tx.payment_id]
    );

    const { rows: [ord] } = await db.query<{
      id: string;
      token_number: string;
      status: string;
      business_date: string;
    }>(
      `UPDATE orders SET payment_status = 'paid',
         status = CASE WHEN status = 'awaiting_verification' THEN 'accepted' ELSE status END,
         accepted_at = CASE WHEN status = 'awaiting_verification' THEN NOW() ELSE accepted_at END,
         updated_at = NOW()
       WHERE restaurant_id = $1 AND id = $2 RETURNING id, token_number, status, business_date::text`,
      [params.restaurantId, pay.order_id]
    );

    await db.query(
      `INSERT INTO payment_ledger_entries (restaurant_id, order_id, payment_id, entry_type, amount_poisha, method, notes, business_date)
       VALUES ($1, $2, $3, 'sale_online', $4, 'online', $5, $6)`,
      [params.restaurantId, pay.order_id, pay.id, params.amountPoisha, `SSLCommerz ${params.tranId}`, ord.business_date]
    );

    await db.query(
      `INSERT INTO payment_webhook_events (restaurant_id, provider, external_event_id, signature_valid, payload, processing_status, processed_at)
       VALUES ($1, 'sslcommerz', $2, TRUE, $3::jsonb, 'processed', NOW())
       ON CONFLICT (provider, external_event_id) DO UPDATE SET processing_status = 'processed', processed_at = NOW()`,
      [params.restaurantId, params.externalEventId, JSON.stringify(params.rawPayload)]
    );

    await writeAuditLog(db, {
      restaurantId: params.restaurantId,
      actorRole: 'payment_webhook',
      action: 'payment.online_confirmed',
      entityType: 'payment',
      entityId: pay.id,
      afterData: { tranId: params.tranId, valId: params.valId, amountPoisha: params.amountPoisha },
    });

    realtimeBus.publish({
      eventId: crypto.randomUUID(),
      restaurantId: params.restaurantId,
      type: 'PaymentConfirmed',
      orderId: ord.id,
      version: 1,
      timestamp: new Date().toISOString(),
      data: { tokenNumber: ord.token_number, paymentStatus: 'paid', orderStatus: ord.status },
    });

    try {
      await triggerPaymentSucceededEmail(db, {
        restaurantId: params.restaurantId,
        orderId: ord.id,
        paymentId: pay.id,
        paymentMethod: 'online',
        amountPoisha: params.amountPoisha,
        currency: params.currency || 'BDT',
      });
    } catch (emailErr) {
      console.error('[Email Trigger Error]', emailErr instanceof Error ? emailErr.message : 'payment.succeeded');
    }

    try {
      await earnLoyaltyPointsForOrder(db, { restaurantId: params.restaurantId, orderId: ord.id });
    } catch (loyErr) {
      console.error('[Loyalty Earn Error]', loyErr instanceof Error ? loyErr.message : 'earn');
    }

    return { deduplicated: false, status: 'paid', orderId: ord.id };
  });
}

export async function verifyCashPaymentByStaff(params: {
  restaurantId: string;
  orderId: string;
  staffUserId: string;
  staffRole: string;
  receivedAmountPoisha: number;
  notes?: string;
}) {
  return withTenantContext(params.restaurantId, async (db) => {
    const { rows: payRows } = await db.query<{
      id: string;
      amount_poisha: string;
      status: string;
    }>(
      `SELECT id, amount_poisha, status FROM payments WHERE restaurant_id = $1 AND order_id = $2 FOR UPDATE`,
      [params.restaurantId, params.orderId]
    );
    if (payRows.length === 0) throw new DomainError('Payment record not found', 404, 'PAYMENT_NOT_FOUND');
    const pay = payRows[0];
    if (pay.status === 'paid') {
      throw new DomainError('Order payment is already verified as paid', 409, 'ALREADY_PAID');
    }

    const expectedAmount = Number(pay.amount_poisha);
    if (params.receivedAmountPoisha < expectedAmount) {
      throw new DomainError('Received cash is less than the order total', 400, 'INSUFFICIENT_CASH');
    }
    const changeGiven = params.receivedAmountPoisha - expectedAmount;

    await db.query(
      `INSERT INTO cash_verifications (restaurant_id, payment_id, order_id, verified_by_user_id, received_amount_poisha, change_given_poisha, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [params.restaurantId, pay.id, params.orderId, params.staffUserId, params.receivedAmountPoisha, changeGiven, params.notes ?? null]
    );

    await db.query(
      `UPDATE payments SET status = 'paid', paid_at = NOW(), updated_at = NOW() WHERE restaurant_id = $1 AND id = $2`,
      [params.restaurantId, pay.id]
    );

    const { rows: [rest] } = await db.query<{ timezone: string }>(`SELECT timezone FROM restaurants WHERE id = $1`, [params.restaurantId]);
    const bDate = getBusinessDate(rest.timezone, 4);

    const { rows: [ord] } = await db.query<{ id: string; token_number: string; status: string }>(
      `UPDATE orders SET payment_status = 'paid',
         status = CASE WHEN status = 'awaiting_verification' OR status = 'submitted' THEN 'accepted' ELSE status END,
         accepted_at = CASE WHEN status IN ('awaiting_verification', 'submitted') THEN NOW() ELSE accepted_at END,
         updated_at = NOW()
       WHERE restaurant_id = $1 AND id = $2 RETURNING id, token_number, status`,
      [params.restaurantId, params.orderId]
    );

    await db.query(
      `INSERT INTO payment_ledger_entries (restaurant_id, order_id, payment_id, entry_type, amount_poisha, method, actor_user_id, notes, business_date)
       VALUES ($1, $2, $3, 'sale_cash', $4, 'cash', $5, $6, $7)`,
      [params.restaurantId, params.orderId, pay.id, expectedAmount, params.staffUserId, params.notes ?? 'Counter cash verified', bDate]
    );

    await writeAuditLog(db, {
      restaurantId: params.restaurantId,
      actorUserId: params.staffUserId,
      actorRole: params.staffRole,
      action: 'payment.cash_verified',
      entityType: 'payment',
      entityId: pay.id,
      reason: params.notes ?? 'Counter cash payment verified',
      afterData: { expectedAmount, receivedAmount: params.receivedAmountPoisha, changeGiven },
    });

    realtimeBus.publish({
      eventId: crypto.randomUUID(),
      restaurantId: params.restaurantId,
      type: 'PaymentConfirmed',
      orderId: ord.id,
      version: 1,
      timestamp: new Date().toISOString(),
      data: { tokenNumber: ord.token_number, paymentStatus: 'paid', orderStatus: ord.status },
    });

    try {
      await triggerPaymentSucceededEmail(db, {
        restaurantId: params.restaurantId,
        orderId: ord.id,
        paymentId: pay.id,
        paymentMethod: 'cash',
        amountPoisha: expectedAmount,
        currency: 'BDT',
      });
    } catch (emailErr) {
      console.error('[Email Trigger Error]', emailErr instanceof Error ? emailErr.message : 'payment.succeeded');
    }

    try {
      await earnLoyaltyPointsForOrder(db, { restaurantId: params.restaurantId, orderId: ord.id });
    } catch (loyErr) {
      console.error('[Loyalty Earn Error]', loyErr instanceof Error ? loyErr.message : 'earn');
    }

    return { paymentId: pay.id, orderId: ord.id, changeGivenPoisha: changeGiven, orderStatus: ord.status };
  });
}

export async function recordFailedOrCancelledOnlinePayment(params: {
  restaurantId: string;
  tranId: string;
  outcome: 'failed' | 'cancelled';
  externalEventId: string;
  rawPayload: Record<string, unknown>;
  reason: string;
}) {
  return withTenantContext(params.restaurantId, async (db) => {
    const { rows: existingEvent } = await db.query<{ processing_status: string }>(
      `SELECT processing_status FROM payment_webhook_events
       WHERE provider = 'sslcommerz' AND external_event_id = $1 LIMIT 1`,
      [params.externalEventId]
    );
    if (existingEvent.length > 0 && existingEvent[0].processing_status === 'processed') {
      return { deduplicated: true, status: params.outcome };
    }

    const { rows: txRows } = await db.query<{
      id: string;
      payment_id: string;
      status: string;
    }>(
      `SELECT id, payment_id, status FROM payment_transactions
       WHERE restaurant_id = $1 AND gateway_tran_id = $2 FOR UPDATE`,
      [params.restaurantId, params.tranId]
    );
    if (txRows.length === 0) throw new DomainError('Transaction not found', 404, 'TX_NOT_FOUND');
    const tx = txRows[0];

    const { rows: payRows } = await db.query<{ id: string; order_id: string; status: string }>(
      `SELECT id, order_id, status FROM payments WHERE restaurant_id = $1 AND id = $2 FOR UPDATE`,
      [params.restaurantId, tx.payment_id]
    );
    const pay = payRows[0];
    if (!pay) throw new DomainError('Payment record not found', 404, 'PAYMENT_NOT_FOUND');

    // Never downgrade an already paid order
    if (pay.status === 'paid') {
      return { deduplicated: true, alreadyPaid: true, status: 'paid' };
    }

    await db.query(
      `UPDATE payment_transactions SET status = $1, raw_response = $2::jsonb
       WHERE restaurant_id = $3 AND id = $4`,
      [params.outcome, JSON.stringify(params.rawPayload), params.restaurantId, tx.id]
    );

    await db.query(
      `UPDATE payments SET status = $1, failure_reason = $2, updated_at = NOW() WHERE restaurant_id = $3 AND id = $4`,
      [params.outcome, params.reason, params.restaurantId, pay.id]
    );

    await db.query(
      `UPDATE orders SET payment_status = $1, updated_at = NOW()
       WHERE restaurant_id = $2 AND id = $3 AND payment_status != 'paid'`,
      [params.outcome, params.restaurantId, pay.order_id]
    );

    await db.query(
      `INSERT INTO payment_webhook_events (restaurant_id, provider, external_event_id, signature_valid, payload, processing_status, error_message, processed_at)
       VALUES ($1, 'sslcommerz', $2, TRUE, $3::jsonb, 'processed', $4, NOW())
       ON CONFLICT (provider, external_event_id) DO UPDATE SET processing_status = 'processed', processed_at = NOW()`,
      [params.restaurantId, params.externalEventId, JSON.stringify(params.rawPayload), params.reason]
    );

    await writeAuditLog(db, {
      restaurantId: params.restaurantId,
      actorRole: 'payment_webhook',
      action: `payment.online_${params.outcome}`,
      entityType: 'payment',
      entityId: pay.id,
      reason: params.reason,
      afterData: { tranId: params.tranId, outcome: params.outcome },
    });

    return { deduplicated: false, status: params.outcome, orderId: pay.order_id };
  });
}
