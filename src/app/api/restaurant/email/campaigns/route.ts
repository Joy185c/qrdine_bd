import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { getTenantEmailQuotaSnapshot } from '@/lib/email/quota';
import { createUnsubscribeToken, resolveTenantSenderIdentity } from '@/lib/email/rules';
import { renderMarketingCampaignEmail } from '@/lib/email/templates';
import { enqueueEmailJob, processEmailQueueBatch } from '@/lib/email/queue';
import { writeAuditLog } from '@/lib/audit';
import { env } from '@/lib/env';

async function getEligibleMarketingRecipients(db: Parameters<Parameters<typeof withTenantContext>[1]>[0], restaurantId: string) {
  const { rows } = await db.query<{
    customer_id: string;
    email: string;
    display_name: string | null;
  }>(
    `SELECT c.id AS customer_id, u.email, COALESCE(up.full_name, c.display_name, 'Valued Guest') AS display_name
     FROM customers c
     JOIN users u ON u.id = c.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE c.restaurant_id = $1
       AND c.marketing_opt_in = TRUE
       AND u.is_active = TRUE
       AND u.email IS NOT NULL
       AND u.email_verified_at IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM email_suppressions es
         WHERE LOWER(es.email) = LOWER(u.email)
           AND (es.scope = 'global' OR es.restaurant_id = $1)
       )
     ORDER BY c.created_at DESC`,
    [restaurantId]
  );
  return rows;
}

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['marketing.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const [quota, campaigns, recipients] = await Promise.all([
        getTenantEmailQuotaSnapshot(db, ctx.restaurantId),
        db.query(
          `SELECT * FROM email_marketing_campaigns WHERE restaurant_id = $1 ORDER BY created_at DESC LIMIT 30`,
          [ctx.restaurantId]
        ),
        getEligibleMarketingRecipients(db, ctx.restaurantId),
      ]);

      return {
        allowMarketing: quota.allowMarketing,
        remainingMarketingDaily: quota.remaining.dailyMarketing,
        remainingMarketingMonthly: quota.remaining.monthlyMarketing,
        eligibleRecipientCount: recipients.length,
        campaigns: campaigns.rows,
      };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const CampaignActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save_draft'),
    campaignId: z.string().uuid().optional(),
    name: z.string().min(2).max(100),
    subject: z.string().min(2).max(150),
    previewText: z.string().max(160).optional(),
    bodyHtml: z.string().min(5).max(20000),
    bodyText: z.string().min(5).max(10000),
  }),
  z.object({
    action: z.literal('preview'),
    subject: z.string().min(1),
    previewText: z.string().optional(),
    bodyHtml: z.string().min(1),
    bodyText: z.string().min(1),
  }),
  z.object({
    action: z.literal('send_campaign'),
    campaignId: z.string().uuid(),
    confirmed: z.literal(true),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['marketing.manage']);
    const body = CampaignActionSchema.parse(await req.json());

    const result = await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'preview') {
        const identity = await resolveTenantSenderIdentity(db, ctx.restaurantId);
        const rendered = renderMarketingCampaignEmail({
          shopName: identity.shopName,
          logoUrl: identity.logoUrl,
          accentColor: identity.accentColor,
          subject: body.subject,
          previewText: body.previewText,
          bodyHtml: body.bodyHtml,
          bodyText: body.bodyText,
          unsubscribeUrl: `${env.appUrl}/api/public/email/unsubscribe?token=preview`,
        });
        return { preview: rendered };
      }

      if (body.action === 'save_draft') {
        const recipients = await getEligibleMarketingRecipients(db, ctx.restaurantId);
        if (body.campaignId) {
          const { rows: [updated] } = await db.query(
            `UPDATE email_marketing_campaigns
             SET name = $1, subject = $2, preview_text = $3, body_html = $4, body_text = $5,
                 eligible_count = $6, updated_at = NOW()
             WHERE id = $7 AND restaurant_id = $8 AND status = 'draft'
             RETURNING *`,
            [
              body.name.trim(),
              body.subject.trim(),
              body.previewText?.trim() || null,
              body.bodyHtml,
              body.bodyText,
              recipients.length,
              body.campaignId,
              ctx.restaurantId,
            ]
          );
          if (!updated) throw new DomainError('Draft campaign not found or already sent.', 404, 'CAMPAIGN_NOT_EDITABLE');
          return { campaign: updated };
        }

        const { rows: [created] } = await db.query(
          `INSERT INTO email_marketing_campaigns (
             restaurant_id, name, subject, preview_text, body_html, body_text,
             eligible_count, status, created_by_user_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8)
           RETURNING *`,
          [
            ctx.restaurantId,
            body.name.trim(),
            body.subject.trim(),
            body.previewText?.trim() || null,
            body.bodyHtml,
            body.bodyText,
            recipients.length,
            ctx.userId,
          ]
        );
        return { campaign: created };
      }

      // send_campaign
      const quota = await getTenantEmailQuotaSnapshot(db, ctx.restaurantId);
      if (!quota.allowMarketing) {
        throw new DomainError('Marketing campaigns require an active Premium Email plan.', 403, 'MARKETING_PLAN_REQUIRED');
      }

      const { rows: [camp] } = await db.query<{
        id: string;
        subject: string;
        preview_text: string | null;
        body_html: string;
        body_text: string;
        status: string;
      }>(
        `SELECT id, subject, preview_text, body_html, body_text, status
         FROM email_marketing_campaigns
         WHERE id = $1 AND restaurant_id = $2 LIMIT 1`,
        [body.campaignId, ctx.restaurantId]
      );
      if (!camp) throw new DomainError('Campaign not found.', 404, 'CAMPAIGN_NOT_FOUND');
      if (camp.status !== 'draft') {
        throw new DomainError('Campaign has already been queued or sent.', 409, 'CAMPAIGN_ALREADY_SENT');
      }

      const recipients = await getEligibleMarketingRecipients(db, ctx.restaurantId);
      if (recipients.length === 0) {
        throw new DomainError('No eligible opted-in verified recipients found.', 400, 'NO_ELIGIBLE_RECIPIENTS');
      }
      if (recipients.length > quota.remaining.dailyMarketing || recipients.length > quota.remaining.monthlyMarketing) {
        throw new DomainError(
          `Campaign has ${recipients.length} recipients, exceeding remaining marketing quota (${quota.remaining.dailyMarketing} daily / ${quota.remaining.monthlyMarketing} monthly).`,
          429,
          'MARKETING_QUOTA_EXCEEDED'
        );
      }

      const identity = await resolveTenantSenderIdentity(db, ctx.restaurantId);
      await db.query(
        `UPDATE email_marketing_campaigns SET status = 'sending', eligible_count = $2, sent_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [camp.id, recipients.length]
      );

      let queuedCount = 0;
      for (const r of recipients) {
        const token = createUnsubscribeToken(ctx.restaurantId, r.email);
        const unsubUrl = `${env.appUrl}/api/public/email/unsubscribe?token=${encodeURIComponent(token)}`;
        const rendered = renderMarketingCampaignEmail({
          shopName: identity.shopName,
          logoUrl: identity.logoUrl,
          accentColor: identity.accentColor,
          subject: camp.subject,
          previewText: camp.preview_text,
          bodyHtml: camp.body_html,
          bodyText: camp.body_text,
          unsubscribeUrl: unsubUrl,
        });
        const enq = await enqueueEmailJob(db, {
          restaurantId: ctx.restaurantId,
          category: 'marketing',
          eventType: 'marketing.campaign',
          idempotencyKey: `campaign:${camp.id}:${r.customer_id}`,
          providerScope: identity.providerScope,
          tenantProviderId: identity.tenantProviderId,
          customerId: r.customer_id,
          campaignId: camp.id,
          recipientEmail: r.email,
          fromHeader: identity.fromHeader,
          replyTo: identity.replyTo,
          subject: rendered.subject,
          htmlBody: rendered.html,
          textBody: rendered.text,
          payloadMeta: { campaignId: camp.id },
        });
        if (enq.enqueued) queuedCount += 1;
      }

      const batch = await processEmailQueueBatch(db, { restaurantId: ctx.restaurantId, batchSize: 50 });
      await db.query(
        `UPDATE email_marketing_campaigns
         SET status = CASE WHEN $2 = 0 THEN 'completed' ELSE status END, updated_at = NOW()
         WHERE id = $1`,
        [camp.id, Math.max(0, queuedCount - batch.sent)]
      );

      await writeAuditLog(db, {
        restaurantId: ctx.restaurantId,
        actorUserId: ctx.userId,
        actorRole: ctx.roleCode,
        action: 'email.campaign_dispatched',
        entityType: 'email_marketing_campaigns',
        entityId: camp.id,
        afterData: { queuedCount, sentNow: batch.sent },
      });

      return { queuedCount, batch };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
