import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { withPlatformContextNoBootstrap } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';

/**
 * Verifies Resend / Svix HMAC-SHA256 webhook signature.
 * Header format: svix-id, svix-timestamp, svix-signature (e.g. "v1,<base64>")
 */
export function verifyResendWebhookSignature(params: {
  rawBody: string;
  svixId: string | null;
  svixTimestamp: string | null;
  svixSignature: string | null;
  secret: string;
}): boolean {
  if (!params.secret || !params.svixId || !params.svixTimestamp || !params.svixSignature) {
    return false;
  }
  const tsNum = Number(params.svixTimestamp);
  if (!Number.isFinite(tsNum)) return false;
  // Reject replay older than 5 minutes
  if (Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) {
    return false;
  }

  const secretKey = params.secret.startsWith('whsec_')
    ? Buffer.from(params.secret.slice(6), 'base64')
    : Buffer.from(params.secret, 'utf8');

  const signedContent = `${params.svixId}.${params.svixTimestamp}.${params.rawBody}`;
  const expected = crypto.createHmac('sha256', secretKey).update(signedContent).digest('base64');

  const signatures = params.svixSignature.split(' ').map((s) => {
    const idx = s.indexOf(',');
    return idx >= 0 ? s.slice(idx + 1) : s;
  });

  return signatures.some((sig) => {
    if (sig.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expected, 'utf8'));
  });
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const webhookSecret = process.env.RESEND_WEBHOOK_SECRET ?? '';

    if (webhookSecret) {
      const ok = verifyResendWebhookSignature({
        rawBody,
        svixId: req.headers.get('svix-id'),
        svixTimestamp: req.headers.get('svix-timestamp'),
        svixSignature: req.headers.get('svix-signature'),
        secret: webhookSecret,
      });
      if (!ok) {
        throw new DomainError('Invalid Resend webhook signature', 401, 'INVALID_WEBHOOK_SIGNATURE');
      }
    } else if (process.env.NODE_ENV === 'production') {
      throw new DomainError('RESEND_WEBHOOK_SECRET is required in production', 503, 'WEBHOOK_UNCONFIGURED');
    }

    const event = JSON.parse(rawBody) as {
      type?: string;
      data?: {
        email_id?: string;
        to?: string[];
        reason?: string;
      };
    };

    const emailId = event.data?.email_id;
    const eventType = event.type ?? '';
    if (!emailId) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    await withPlatformContextNoBootstrap(async (db) => {
      const { rows: [job] } = await db.query<{
        id: string;
        restaurant_id: string;
        campaign_id: string | null;
        recipient_email: string;
      }>(
        `SELECT id, restaurant_id, campaign_id, recipient_email
         FROM email_jobs WHERE provider_message_id = $1 LIMIT 1`,
        [emailId]
      );

      if (!job) return;

      if (eventType === 'email.delivered') {
        await db.query(
          `UPDATE email_jobs SET status = 'delivered', delivered_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [job.id]
        );
        await db.query(
          `UPDATE email_delivery_logs SET status = 'delivered', updated_at = NOW() WHERE job_id = $1`,
          [job.id]
        );
        if (job.campaign_id) {
          await db.query(
            `UPDATE email_marketing_campaigns SET delivered_count = delivered_count + 1, updated_at = NOW() WHERE id = $1`,
            [job.campaign_id]
          );
        }
      } else if (eventType === 'email.bounced' || eventType === 'email.complained') {
        const mapped = eventType === 'email.bounced' ? 'bounced' : 'complained';
        await db.query(
          `UPDATE email_jobs SET status = $2, last_error = $3, updated_at = NOW() WHERE id = $1`,
          [job.id, mapped, event.data?.reason ?? mapped]
        );
        await db.query(
          `UPDATE email_delivery_logs SET status = $2, error_message = $3, updated_at = NOW() WHERE job_id = $1`,
          [job.id, mapped, event.data?.reason ?? mapped]
        );
        await db.query(
          `INSERT INTO email_suppressions (restaurant_id, email, reason, scope, source_event_id)
           VALUES ($1, $2, $3, 'global', $4)
           ON CONFLICT (COALESCE(restaurant_id, '00000000-0000-0000-0000-000000000000'::uuid), LOWER(email), reason)
           DO NOTHING`,
          [job.restaurant_id, job.recipient_email.toLowerCase(), mapped, emailId]
        );
        if (job.campaign_id) {
          await db.query(
            `UPDATE email_marketing_campaigns SET failed_count = failed_count + 1, updated_at = NOW() WHERE id = $1`,
            [job.campaign_id]
          );
        }
      } else if (eventType === 'email.delivery_delayed') {
        await db.query(
          `UPDATE email_delivery_logs SET error_message = 'Delivery delayed by recipient MX', updated_at = NOW() WHERE job_id = $1`,
          [job.id]
        );
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
