import { withPlatformContextNoBootstrap, type DbExecutor } from '@/lib/db';
import { reserveAndConsumeQuota } from './quota';
import { resolveCentralEmailProvider, resolveShopOwnedEmailProvider } from './providers/registry';

export interface EnqueueEmailJobInput {
  restaurantId: string;
  category: 'transactional' | 'marketing';
  eventType: 'payment.succeeded' | 'seat_booking.confirmed' | 'marketing.campaign';
  idempotencyKey: string;
  providerScope: 'central' | 'shop_owned';
  tenantProviderId?: string | null;
  customerId?: string | null;
  campaignId?: string | null;
  recipientEmail: string;
  fromHeader: string;
  replyTo?: string | null;
  subject: string;
  htmlBody: string;
  textBody: string;
  payloadMeta?: Record<string, unknown>;
}

export async function isEmailSuppressed(
  db: DbExecutor,
  restaurantId: string,
  email: string
): Promise<string | null> {
  const clean = email.trim().toLowerCase();
  const { rows } = await db.query<{ reason: string }>(
    `SELECT reason FROM email_suppressions
     WHERE LOWER(email) = $1
       AND (scope = 'global' OR restaurant_id = $2)
     LIMIT 1`,
    [clean, restaurantId]
  );
  return rows[0]?.reason ?? null;
}

export async function enqueueEmailJob(
  db: DbExecutor,
  input: EnqueueEmailJobInput
): Promise<{ enqueued: boolean; jobId?: string; skippedReason?: string }> {
  const cleanEmail = input.recipientEmail.trim().toLowerCase();
  const suppressed = await isEmailSuppressed(db, input.restaurantId, cleanEmail);
  if (suppressed) {
    return { enqueued: false, skippedReason: `Suppressed (${suppressed})` };
  }

  const priority = input.category === 'transactional' ? 1 : 50;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO email_jobs (
       restaurant_id, category, event_type, idempotency_key, priority,
       provider_scope, tenant_provider_id, customer_id, campaign_id,
       recipient_email, from_header, reply_to, subject, html_body, text_body,
       status, payload_meta
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'queued', $16::jsonb)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      input.restaurantId,
      input.category,
      input.eventType,
      input.idempotencyKey,
      priority,
      input.providerScope,
      input.tenantProviderId ?? null,
      input.customerId ?? null,
      input.campaignId ?? null,
      cleanEmail,
      input.fromHeader,
      input.replyTo ?? null,
      input.subject,
      input.htmlBody,
      input.textBody,
      JSON.stringify(input.payloadMeta ?? {}),
    ]
  );

  if (rows.length === 0) {
    return { enqueued: false, skippedReason: 'Duplicate idempotency key' };
  }

  const jobId = rows[0].id;
  await db.query(
    `INSERT INTO email_delivery_logs (
       restaurant_id, job_id, category, provider_scope, event_type, campaign_id,
       recipient_email, template_code, subject, provider, status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'queued')`,
    [
      input.restaurantId,
      jobId,
      input.category,
      input.providerScope,
      input.eventType,
      input.campaignId ?? null,
      cleanEmail,
      input.eventType,
      input.subject,
      input.providerScope,
    ]
  );

  return { enqueued: true, jobId };
}

async function notifyQuotaExhaustedOnce(
  _db: DbExecutor,
  restaurantId: string,
  reason: string
): Promise<void> {
  try {
    await withPlatformContextNoBootstrap(async (pdb) => {
      const title = 'Email Quota Exhausted — Transactional Emails Queued';
      const targetJson = JSON.stringify([restaurantId]);
      const { rows } = await pdb.query(
        `SELECT id FROM platform_announcements
         WHERE target_scope = 'selected'
           AND target_restaurant_ids @> $1::jsonb
           AND title = $2
           AND created_at > NOW() - INTERVAL '12 hours'
         LIMIT 1`,
        [targetJson, title]
      );
      if (rows.length === 0) {
        await pdb.query(
          `INSERT INTO platform_announcements (title, body, target_scope, target_restaurant_ids, priority, is_published)
           VALUES ($1, $2, 'selected', $3::jsonb, 'warning', TRUE)`,
          [title, `${reason} Pending transactional emails remain safely queued and will resume when quota is available.`, targetJson]
        );
      }
    });
  } catch {
    // Non-fatal if announcements table is unavailable
  }
}

export async function processEmailQueueBatch(
  db: DbExecutor,
  options?: { restaurantId?: string; batchSize?: number }
): Promise<{ processed: number; sent: number; deferred: number; failed: number; deadLettered: number }> {
  const limit = Math.min(Math.max(options?.batchSize ?? 25, 1), 100);
  const whereRest = options?.restaurantId ? `AND restaurant_id = $2` : '';
  const params = options?.restaurantId ? [limit, options.restaurantId] : [limit];

  const { rows: jobs } = await db.query<{
    id: string;
    restaurant_id: string;
    category: 'transactional' | 'marketing';
    event_type: string;
    provider_scope: 'central' | 'shop_owned';
    tenant_provider_id: string | null;
    campaign_id: string | null;
    recipient_email: string;
    from_header: string;
    reply_to: string | null;
    subject: string;
    html_body: string;
    text_body: string;
    attempts: number;
    max_attempts: number;
  }>(
    `SELECT id, restaurant_id, category, event_type, provider_scope, tenant_provider_id,
            campaign_id, recipient_email, from_header, reply_to, subject, html_body, text_body,
            attempts, max_attempts
     FROM email_jobs
     WHERE status IN ('queued', 'quota_deferred')
       AND next_attempt_at <= NOW()
       ${whereRest}
     ORDER BY priority ASC, next_attempt_at ASC
     LIMIT $1`,
    params
  );

  let sent = 0;
  let deferred = 0;
  let failed = 0;
  let deadLettered = 0;

  for (const job of jobs) {
    // Claim job
    const { rows: claimed } = await db.query<{ id: string }>(
      `UPDATE email_jobs SET status = 'processing', updated_at = NOW()
       WHERE id = $1 AND status IN ('queued', 'quota_deferred')
       RETURNING id`,
      [job.id]
    );
    if (claimed.length === 0) continue;

    // Re-check suppression before sending
    const suppressed = await isEmailSuppressed(db, job.restaurant_id, job.recipient_email);
    if (suppressed) {
      await db.query(
        `UPDATE email_jobs SET status = 'cancelled', last_error = $2, updated_at = NOW() WHERE id = $1`,
        [job.id, `Suppressed (${suppressed})`]
      );
      await db.query(
        `UPDATE email_delivery_logs SET status = 'skipped', error_message = $2, updated_at = NOW() WHERE job_id = $1`,
        [job.id, `Suppressed (${suppressed})`]
      );
      continue;
    }

    // Reserve quota atomically
    const quota = await reserveAndConsumeQuota(db, {
      restaurantId: job.restaurant_id,
      category: job.category,
      providerScope: job.provider_scope,
    });
    if (!quota.allowed) {
      deferred += 1;
      await db.query(
        `UPDATE email_jobs
         SET status = 'quota_deferred',
             next_attempt_at = NOW() + INTERVAL '15 minutes',
             last_error = $2,
             updated_at = NOW()
         WHERE id = $1`,
        [job.id, quota.reason ?? 'Quota exhausted']
      );
      if (job.category === 'transactional') {
        await notifyQuotaExhaustedOnce(db, job.restaurant_id, quota.reason ?? 'Quota exhausted');
      }
      continue;
    }

    // Resolve provider
    try {
      const resolved =
        job.provider_scope === 'shop_owned' && job.tenant_provider_id
          ? await resolveShopOwnedEmailProvider(db, job.restaurant_id, job.tenant_provider_id)
          : await resolveCentralEmailProvider(db);

      const res = await resolved.adapter.sendEmail({
        from: job.from_header,
        to: job.recipient_email,
        replyTo: job.reply_to,
        subject: job.subject,
        html: job.html_body,
        text: job.text_body,
      });

      if (res.ok) {
        sent += 1;
        await db.query(
          `UPDATE email_jobs
           SET status = 'sent', provider_message_id = $2, sent_at = NOW(),
               attempts = attempts + 1, last_error = NULL, updated_at = NOW()
           WHERE id = $1`,
          [job.id, res.messageId ?? null]
        );
        await db.query(
          `UPDATE email_delivery_logs
           SET status = 'sent', provider = $2, provider_message_id = $3, updated_at = NOW()
           WHERE job_id = $1`,
          [job.id, resolved.providerName, res.messageId ?? null]
        );
        if (job.campaign_id) {
          await db.query(
            `UPDATE email_marketing_campaigns SET sent_count = sent_count + 1, updated_at = NOW() WHERE id = $1`,
            [job.campaign_id]
          );
        }
      } else {
        const nextAttempts = job.attempts + 1;
        const isDead = Boolean(res.error?.permanent) || nextAttempts >= job.max_attempts;
        const backoffSecs = Math.min(3600, Math.pow(2, nextAttempts) * 30);
        if (isDead) deadLettered += 1;
        else failed += 1;

        await db.query(
          `UPDATE email_jobs
           SET status = $2,
               attempts = $3,
               next_attempt_at = NOW() + make_interval(secs => $4::int),
               last_error = $5,
               updated_at = NOW()
           WHERE id = $1`,
          [job.id, isDead ? 'dead_letter' : 'queued', nextAttempts, backoffSecs, res.error?.message ?? 'Send failed']
        );
        await db.query(
          `UPDATE email_delivery_logs
           SET status = $2, provider = $3, error_message = $4, updated_at = NOW()
           WHERE job_id = $1`,
          [job.id, isDead ? 'dead_letter' : 'failed', resolved.providerName, res.error?.message ?? 'Send failed']
        );
        if (isDead && job.campaign_id) {
          await db.query(
            `UPDATE email_marketing_campaigns SET failed_count = failed_count + 1, updated_at = NOW() WHERE id = $1`,
            [job.campaign_id]
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Provider resolution failure';
      const nextAttempts = job.attempts + 1;
      const isDead = nextAttempts >= job.max_attempts;
      if (isDead) deadLettered += 1;
      else failed += 1;
      await db.query(
        `UPDATE email_jobs
         SET status = $2, attempts = $3, next_attempt_at = NOW() + INTERVAL '5 minutes',
             last_error = $4, updated_at = NOW()
         WHERE id = $1`,
        [job.id, isDead ? 'dead_letter' : 'queued', nextAttempts, msg.slice(0, 400)]
      );
      await db.query(
        `UPDATE email_delivery_logs SET status = $2, error_message = $3, updated_at = NOW() WHERE job_id = $1`,
        [job.id, isDead ? 'dead_letter' : 'failed', msg.slice(0, 400)]
      );
    }
  }

  return { processed: jobs.length, sent, deferred, failed, deadLettered };
}
