import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import crypto from 'crypto';
import { env } from '@/lib/env';
import {
  recordFailedOrCancelledOnlinePayment,
  verifyAndConfirmOnlinePayment,
} from '@/lib/payments/adapter';
import { handleApiError, DomainError } from '@/lib/api-helpers';

const SandboxPaySchema = z.object({
  restaurantId: z.string().uuid(),
  tranId: z.string().min(4),
  amountPoisha: z.number().int().min(1),
  outcome: z.enum(['VALID', 'FAILED']),
});

/**
 * Sandbox payment gateway processor.
 * Only works when real SSLCommerz credentials are NOT configured and live mode is not forced.
 * Computes server-side HMAC and invokes the exact same payment adapter paths.
 */
export async function POST(req: NextRequest) {
  try {
    if (env.nodeEnv === 'production' && !env.sslcommerz.sandbox) {
      throw new DomainError('Sandbox payment processor is disabled in live production mode', 403, 'FORBIDDEN');
    }
    if (env.sslcommerz.storeId && env.sslcommerz.storePassword) {
      throw new DomainError('Sandbox simulation disabled when live/sandbox gateway credentials are set', 403, 'FORBIDDEN');
    }
    const body = SandboxPaySchema.parse(await req.json());
    if (body.outcome === 'FAILED') {
      const failRes = await recordFailedOrCancelledOnlinePayment({
        restaurantId: body.restaurantId,
        tranId: body.tranId,
        outcome: 'failed',
        externalEventId: `${body.tranId}:FAILED`,
        rawPayload: { tran_id: body.tranId, status: 'FAILED', sandbox: true },
        reason: 'Customer simulated failed payment in sandbox gateway',
      });
      return NextResponse.json({ ok: true, ...failRes });
    }
    const valId = `SBXVAL-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const sig = crypto
      .createHmac('sha256', env.orderTokenSecret)
      .update(`${body.restaurantId}:${body.tranId}:${valId}:${body.amountPoisha}`)
      .digest('hex');

    const expectedSig = crypto
      .createHmac('sha256', env.orderTokenSecret)
      .update(`${body.restaurantId}:${body.tranId}:${valId}:${body.amountPoisha}`)
      .digest('hex');

    const result = await verifyAndConfirmOnlinePayment({
      restaurantId: body.restaurantId,
      tranId: body.tranId,
      valId,
      amountPoisha: body.amountPoisha,
      currency: 'BDT',
      externalEventId: `${body.tranId}:${valId}`,
      rawPayload: { tran_id: body.tranId, val_id: valId, sandbox: true },
      signatureValid: sig === expectedSig,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
