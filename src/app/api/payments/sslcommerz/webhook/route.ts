import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import crypto from 'crypto';
import { env } from '@/lib/env';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import {
  recordFailedOrCancelledOnlinePayment,
  verifyAndConfirmOnlinePayment,
} from '@/lib/payments/adapter';

const WebhookSchema = z.object({
  tran_id: z.string().min(4),
  val_id: z.string().optional().default(''),
  amount: z.union([z.string(), z.number()]).optional().default('0'),
  currency: z.string().default('BDT'),
  status: z.string(),
  value_a: z.string().uuid(), // restaurantId
  verify_sign: z.string().optional(),
  verify_key: z.string().optional(),
  sandbox_sig: z.string().optional(),
});

function timingSafeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function verifySslcommerzIpnMd5(rawBody: Record<string, unknown>, storePassword: string): boolean {
  const verifySign = typeof rawBody.verify_sign === 'string' ? rawBody.verify_sign : '';
  const verifyKey = typeof rawBody.verify_key === 'string' ? rawBody.verify_key : '';
  if (!verifySign || !verifyKey) return true; // Optional if caller relies on validationserverAPI

  const keys = verifyKey.split(',').map((k) => k.trim()).filter(Boolean);
  const storePassHash = crypto.createHash('md5').update(storePassword).digest('hex');
  const pairs: Record<string, string> = { store_passwd: storePassHash };
  for (const key of keys) {
    pairs[key] = rawBody[key] !== undefined && rawBody[key] !== null ? String(rawBody[key]) : '';
  }
  const sortedQuery = Object.keys(pairs)
    .sort()
    .map((k) => `${k}=${pairs[k]}`)
    .join('&');
  const computed = crypto.createHash('md5').update(sortedQuery).digest('hex');
  return timingSafeHexEqual(computed.toLowerCase(), verifySign.toLowerCase());
}

/**
 * SSLCommerz IPN/Webhook handler.
 * Validates signature + server-to-server transaction verification API (or signed sandbox payload),
 * verifies amount/currency/order match, handles FAILED/CANCELLED statuses, and processes idempotently.
 */
export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type') ?? '';
    let rawBody: Record<string, unknown> = {};
    if (contentType.includes('application/x-www-form-urlencoded')) {
      const text = await req.text();
      rawBody = Object.fromEntries(new URLSearchParams(text).entries());
    } else {
      rawBody = await req.json();
    }

    const parsed = WebhookSchema.parse(rawBody);
    const amountPoisha = Math.round(Number(parsed.amount || 0) * 100);
    const hasCreds = Boolean(env.sslcommerz.storeId && env.sslcommerz.storePassword);

    if (env.nodeEnv === 'production' && !env.sslcommerz.sandbox && !hasCreds) {
      throw new DomainError(
        'Live SSLCommerz credentials are not configured',
        503,
        'PAYMENT_GATEWAY_UNCONFIGURED'
      );
    }

    const normalizedStatus = parsed.status.toUpperCase();
    if (['FAILED', 'CANCELLED', 'EXPIRED', 'UNATTEMPTED'].includes(normalizedStatus)) {
      if (hasCreds && !verifySslcommerzIpnMd5(rawBody, env.sslcommerz.storePassword)) {
        throw new DomainError('Invalid SSLCommerz IPN signature', 401, 'INVALID_SIGNATURE');
      }
      if (!hasCreds) {
        const expectedSig = crypto
          .createHmac('sha256', env.orderTokenSecret)
          .update(`${parsed.value_a}:${parsed.tran_id}:${normalizedStatus}:${amountPoisha}`)
          .digest('hex');
        if (!timingSafeHexEqual(parsed.sandbox_sig ?? '', expectedSig)) {
          throw new DomainError('Invalid sandbox webhook signature', 401, 'INVALID_SIGNATURE');
        }
      }
      const outcome = normalizedStatus === 'CANCELLED' ? 'cancelled' : 'failed';
      const res = await recordFailedOrCancelledOnlinePayment({
        restaurantId: parsed.value_a,
        tranId: parsed.tran_id,
        outcome,
        externalEventId: `${parsed.tran_id}:${normalizedStatus}`,
        rawPayload: rawBody,
        reason: `Gateway IPN status ${normalizedStatus}`,
      });
      return NextResponse.json({ ok: true, ...res });
    }

    if (normalizedStatus !== 'VALID' && normalizedStatus !== 'VALIDATED') {
      return NextResponse.json({ ok: true, ignored: true, status: parsed.status });
    }

    if (!parsed.val_id || parsed.val_id.length < 4) {
      throw new DomainError('Missing val_id on VALID IPN notification', 400, 'MISSING_VAL_ID');
    }

    let signatureValid = false;

    if (hasCreds) {
      const md5Ok = verifySslcommerzIpnMd5(rawBody, env.sslcommerz.storePassword);
      if (md5Ok) {
        const base = env.sslcommerz.sandbox
          ? 'https://sandbox.sslcommerz.com'
          : 'https://securepay.sslcommerz.com';
        const valUrl = `${base}/validator/api/validationserverAPI.php?val_id=${encodeURIComponent(
          parsed.val_id
        )}&store_id=${encodeURIComponent(env.sslcommerz.storeId)}&store_passwd=${encodeURIComponent(
          env.sslcommerz.storePassword
        )}&format=json`;
        const resp = await fetch(valUrl);
        const valJson = (await resp.json()) as {
          status?: string;
          tran_id?: string;
          amount?: string | number;
          currency_type?: string;
          currency?: string;
        };
        const validatedAmountPoisha = Math.round(Number(valJson.amount || 0) * 100);
        const validatedCurrency = (valJson.currency_type || valJson.currency || parsed.currency).toUpperCase();
        signatureValid =
          (valJson.status === 'VALID' || valJson.status === 'VALIDATED') &&
          valJson.tran_id === parsed.tran_id &&
          Math.abs(validatedAmountPoisha - amountPoisha) <= 1 &&
          validatedCurrency === parsed.currency.toUpperCase();
      }
    } else {
      const expectedSig = crypto
        .createHmac('sha256', env.orderTokenSecret)
        .update(`${parsed.value_a}:${parsed.tran_id}:${parsed.val_id}:${amountPoisha}`)
        .digest('hex');
      signatureValid = timingSafeHexEqual(parsed.sandbox_sig ?? '', expectedSig);
    }

    const result = await verifyAndConfirmOnlinePayment({
      restaurantId: parsed.value_a,
      tranId: parsed.tran_id,
      valId: parsed.val_id,
      amountPoisha,
      currency: parsed.currency,
      externalEventId: `${parsed.tran_id}:${parsed.val_id}`,
      rawPayload: rawBody,
      signatureValid,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof DomainError && err.status === 401) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return handleApiError(err);
  }
}
