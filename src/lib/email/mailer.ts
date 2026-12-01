import nodemailer from 'nodemailer';
import { env } from '@/lib/env';
import { DbExecutor, withPlatformContextNoBootstrap } from '@/lib/db';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getEmailProviderStatus(): {
  configured: boolean;
  provider: 'resend' | 'smtp' | 'unconfigured';
} {
  if (env.email.resendApiKey) return { configured: true, provider: 'resend' };
  if (env.email.smtpHost) return { configured: true, provider: 'smtp' };
  return { configured: false, provider: 'unconfigured' };
}

export interface EmailSendResult {
  ok: boolean;
  provider: 'resend' | 'smtp' | 'dev_log' | 'unconfigured';
  messageId?: string;
  error?: string;
}

async function logEmailDelivery(
  entry: {
    restaurantId?: string | null;
    recipientEmail: string;
    templateCode: string;
    subject: string;
    provider: string;
    status: 'sent' | 'failed' | 'skipped';
    providerMessageId?: string | null;
    errorMessage?: string | null;
  },
  existingDb?: DbExecutor
) {
  const sql = `INSERT INTO email_delivery_logs (
         restaurant_id, recipient_email, template_code, subject, provider,
         status, provider_message_id, error_message
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;
  const params = [
    entry.restaurantId ?? null,
    entry.recipientEmail,
    entry.templateCode,
    entry.subject,
    entry.provider,
    entry.status,
    entry.providerMessageId ?? null,
    entry.errorMessage ? entry.errorMessage.slice(0, 500) : null,
  ];
  try {
    if (existingDb) {
      await existingDb.query(sql, params);
    } else {
      await withPlatformContextNoBootstrap(async (db) => {
        await db.query(sql, params);
      });
    }
  } catch (err) {
    console.error('[Email Log Error]', err instanceof Error ? err.message : 'Failed to persist email log');
  }
}

export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  templateCode: string;
  restaurantId?: string | null;
  db?: DbExecutor;
}): Promise<EmailSendResult> {
  const { resendApiKey, smtpHost, smtpPort, smtpSecure, smtpUser, smtpPass } = env.email;
  let effectiveFrom = env.email.from;
  let effectiveReplyTo: string | undefined;
  let preferredProvider: 'auto' | 'resend' | 'smtp' | 'disabled' = 'auto';

  try {
    const cfg = await withPlatformContextNoBootstrap(async (db) => {
      const { rows } = await db.query<{
        email_enabled: boolean;
        email_provider: 'auto' | 'resend' | 'smtp' | 'disabled';
        email_sender_name: string;
        email_sender_address: string;
        email_reply_to: string | null;
      }>(
        `SELECT email_enabled, email_provider, email_sender_name, email_sender_address, email_reply_to
         FROM platform_settings WHERE id = 'global' LIMIT 1`
      );
      return rows[0] ?? null;
    });
    if (cfg) {
      if (!cfg.email_enabled || cfg.email_provider === 'disabled') {
        await logEmailDelivery({
          restaurantId: params.restaurantId,
          recipientEmail: params.to,
          templateCode: params.templateCode,
          subject: params.subject,
          provider: 'disabled',
          status: 'skipped',
          errorMessage: 'Email delivery is disabled in platform configuration',
        }, params.db);
        return { ok: false, provider: 'unconfigured', error: 'Email delivery is disabled in platform configuration' };
      }
      preferredProvider = cfg.email_provider;
      if (cfg.email_sender_address) {
        effectiveFrom = cfg.email_sender_name
          ? `${cfg.email_sender_name} <${cfg.email_sender_address}>`
          : cfg.email_sender_address;
      }
      if (cfg.email_reply_to) {
        effectiveReplyTo = cfg.email_reply_to;
      }
    }
  } catch {
    // Fallback to env defaults if platform_settings is unavailable
  }

  const useResend = Boolean(resendApiKey) && (preferredProvider === 'auto' || preferredProvider === 'resend');
  const useSmtp = Boolean(smtpHost) && (preferredProvider === 'auto' || preferredProvider === 'smtp');

  if (useResend) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: effectiveFrom,
          to: [params.to],
          reply_to: effectiveReplyTo,
          subject: params.subject,
          html: params.html,
          text: params.text,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as { id?: string; message?: string; error?: { message?: string } };
      if (!resp.ok) {
        const errMsg = json.message || json.error?.message || `Resend HTTP ${resp.status}`;
        await logEmailDelivery({
          restaurantId: params.restaurantId,
          recipientEmail: params.to,
          templateCode: params.templateCode,
          subject: params.subject,
          provider: 'resend',
          status: 'failed',
          errorMessage: errMsg,
        }, params.db);
        return { ok: false, provider: 'resend', error: errMsg };
      }

      await logEmailDelivery({
        restaurantId: params.restaurantId,
        recipientEmail: params.to,
        templateCode: params.templateCode,
        subject: params.subject,
        provider: 'resend',
        status: 'sent',
        providerMessageId: json.id ?? null,
      }, params.db);
      return { ok: true, provider: 'resend', messageId: json.id };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Resend request failed';
      await logEmailDelivery({
        restaurantId: params.restaurantId,
        recipientEmail: params.to,
        templateCode: params.templateCode,
        subject: params.subject,
        provider: 'resend',
        status: 'failed',
        errorMessage: errMsg,
      }, params.db);
      return { ok: false, provider: 'resend', error: errMsg };
    }
  }

  if (useSmtp) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpSecure || smtpPort === 465,
        auth: smtpUser ? { user: smtpUser, pass: smtpPass } : undefined,
      });
      const info = await transporter.sendMail({
        from: effectiveFrom,
        replyTo: effectiveReplyTo,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
      });
      await logEmailDelivery({
        restaurantId: params.restaurantId,
        recipientEmail: params.to,
        templateCode: params.templateCode,
        subject: params.subject,
        provider: 'smtp',
        status: 'sent',
        providerMessageId: info.messageId ?? null,
      }, params.db);
      return { ok: true, provider: 'smtp', messageId: info.messageId };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'SMTP delivery failed';
      await logEmailDelivery({
        restaurantId: params.restaurantId,
        recipientEmail: params.to,
        templateCode: params.templateCode,
        subject: params.subject,
        provider: 'smtp',
        status: 'failed',
        errorMessage: errMsg,
      }, params.db);
      return { ok: false, provider: 'smtp', error: errMsg };
    }
  }

  if (env.nodeEnv !== 'production') {
    console.info(`[DEV EMAIL:${params.templateCode}] To=${params.to} Subject="${params.subject}"`);
    await logEmailDelivery({
      restaurantId: params.restaurantId,
      recipientEmail: params.to,
      templateCode: params.templateCode,
      subject: params.subject,
      provider: 'dev_log',
      status: 'skipped',
      errorMessage: 'No external email provider configured in local development',
    }, params.db);
    return { ok: false, provider: 'dev_log', error: 'No external email provider configured in dev' };
  }

  // Never log tokens or body contents in production logs
  await logEmailDelivery({
    restaurantId: params.restaurantId,
    recipientEmail: params.to,
    templateCode: params.templateCode,
    subject: params.subject,
    provider: 'unconfigured',
    status: 'failed',
    errorMessage: 'Production email provider not configured (set RESEND_API_KEY or SMTP_HOST)',
  }, params.db);
  return { ok: false, provider: 'unconfigured', error: 'Email provider not configured' };
}

function wrapLayout(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:24px;background:#FAF8F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#18181B;">
    <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E4E4E7;border-radius:16px;padding:32px;">
      <div style="margin-bottom:20px;font-weight:700;font-size:18px;color:#C2410C;">QR Dine</div>
      <h1 style="margin:0 0 12px;font-size:20px;color:#18181B;">${escapeHtml(title)}</h1>
      ${bodyHtml}
      <hr style="border:none;border-top:1px solid #F4F4F5;margin:28px 0 16px;" />
      <p style="margin:0;font-size:12px;color:#71717A;">QR Dine Multi-Tenant Restaurant Operations</p>
    </div>
  </body>
</html>`;
}

export async function sendPasswordResetEmail(params: { to: string; resetUrl: string }) {
  const safeUrl = escapeHtml(params.resetUrl);
  const html = wrapLayout(
    'Reset your QR Dine password',
    `<p style="font-size:14px;line-height:1.6;color:#52525B;">We received a request to reset your password. This link expires in 1 hour.</p>
     <p style="margin:24px 0;"><a href="${safeUrl}" style="display:inline-block;background:#C2410C;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:10px;">Reset Password</a></p>
     <p style="font-size:12px;color:#71717A;">If you did not request this, you can safely ignore this email.</p>`
  );
  const text = `Reset your QR Dine password (valid for 1 hour): ${params.resetUrl}`;
  return sendTransactionalEmail({
    to: params.to,
    subject: 'Reset your QR Dine password',
    html,
    text,
    templateCode: 'password_reset',
  });
}

export async function sendVerificationEmail(params: { to: string; fullName: string; verifyUrl: string }) {
  const safeName = escapeHtml(params.fullName || 'there');
  const safeUrl = escapeHtml(params.verifyUrl);
  const html = wrapLayout(
    'Verify your email address',
    `<p style="font-size:14px;line-height:1.6;color:#52525B;">Hi ${safeName}, please confirm your email address to complete account setup.</p>
     <p style="margin:24px 0;"><a href="${safeUrl}" style="display:inline-block;background:#C2410C;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:10px;">Verify Email</a></p>
     <p style="font-size:12px;color:#71717A;">This verification link expires in 24 hours.</p>`
  );
  const text = `Hi ${params.fullName || 'there'}, verify your QR Dine email: ${params.verifyUrl}`;
  return sendTransactionalEmail({
    to: params.to,
    subject: 'Verify your QR Dine email',
    html,
    text,
    templateCode: 'email_verification',
  });
}

export async function sendRestaurantApprovedEmail(params: {
  restaurantId: string;
  to: string;
  restaurantName: string;
  slug: string;
  loginUrl: string;
  db?: DbExecutor;
}) {
  const safeName = escapeHtml(params.restaurantName);
  const safeLogin = escapeHtml(params.loginUrl);
  const safeSlug = escapeHtml(params.slug);
  const html = wrapLayout(
    `${params.restaurantName} is approved on QR Dine`,
    `<p style="font-size:14px;line-height:1.6;color:#52525B;">Good news! <strong>${safeName}</strong> has been approved and is ready for menu setup, table QR printing, and live orders.</p>
     <p style="font-size:13px;color:#52525B;">Storefront slug: <code>/r/${safeSlug}</code></p>
     <p style="margin:24px 0;"><a href="${safeLogin}" style="display:inline-block;background:#C2410C;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:10px;">Open Restaurant Dashboard</a></p>`
  );
  const text = `${params.restaurantName} is approved on QR Dine! Sign in at ${params.loginUrl} (menu: /r/${params.slug}).`;
  return sendTransactionalEmail({
    restaurantId: params.restaurantId,
    to: params.to,
    subject: `${params.restaurantName} approved — Welcome to QR Dine`,
    html,
    text,
    templateCode: 'restaurant_approved',
    db: params.db,
  });
}

export async function sendOrderStatusEmail(params: {
  restaurantId: string;
  to: string;
  restaurantName: string;
  tokenNumber: string;
  status: string;
  trackingUrl: string;
  db?: DbExecutor;
}) {
  const safeRest = escapeHtml(params.restaurantName);
  const safeToken = escapeHtml(params.tokenNumber);
  const safeStatus = escapeHtml(params.status);
  const safeTrack = escapeHtml(params.trackingUrl);
  const html = wrapLayout(
    `Order #${params.tokenNumber} is ${params.status}`,
    `<p style="font-size:14px;line-height:1.6;color:#52525B;">Your order <strong>#${safeToken}</strong> at <strong>${safeRest}</strong> is now <strong>${safeStatus}</strong>.</p>
     <p style="margin:24px 0;"><a href="${safeTrack}" style="display:inline-block;background:#C2410C;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:10px;">Track Order</a></p>`
  );
  const text = `Order #${params.tokenNumber} at ${params.restaurantName} is ${params.status}. Track: ${params.trackingUrl}`;
  return sendTransactionalEmail({
    restaurantId: params.restaurantId,
    to: params.to,
    subject: `${params.restaurantName}: Order #${params.tokenNumber} is ${params.status}`,
    html,
    text,
    templateCode: 'order_status',
    db: params.db,
  });
}

export async function sendSubscriptionNoticeEmail(params: {
  restaurantId: string;
  to: string;
  restaurantName: string;
  planCode: string;
  billingCycle: string;
  amountPoisha: number;
  db?: DbExecutor;
}) {
  const safeRest = escapeHtml(params.restaurantName);
  const safePlan = escapeHtml(params.planCode.toUpperCase());
  const amountBdt = (params.amountPoisha / 100).toLocaleString('en-BD');
  const html = wrapLayout(
    `Subscription updated: ${params.planCode.toUpperCase()} Plan`,
    `<p style="font-size:14px;line-height:1.6;color:#52525B;">Your subscription for <strong>${safeRest}</strong> is now active on the <strong>${safePlan}</strong> plan (${escapeHtml(params.billingCycle)}, ৳${escapeHtml(amountBdt)}).</p>
     <p style="font-size:12px;color:#71717A;">Invoices are recorded in your Restaurant Admin → Team & Plan dashboard.</p>`
  );
  const text = `Subscription updated for ${params.restaurantName}: ${params.planCode.toUpperCase()} (${params.billingCycle}, BDT ${amountBdt}).`;
  return sendTransactionalEmail({
    restaurantId: params.restaurantId,
    to: params.to,
    subject: `QR Dine Subscription: ${params.restaurantName} (${params.planCode.toUpperCase()})`,
    html,
    text,
    templateCode: 'subscription_notice',
    db: params.db,
  });
}

export async function sendSupportTicketReplyEmail(params: {
  restaurantId?: string | null;
  to: string;
  ticketNumber: string;
  subject: string;
  replyMessage: string;
  db?: DbExecutor;
}) {
  const safeNum = escapeHtml(params.ticketNumber);
  const safeSubj = escapeHtml(params.subject);
  const safeBody = escapeHtml(params.replyMessage).replace(/\n/g, '<br/>');
  const html = wrapLayout(
    `Update on Support Ticket ${params.ticketNumber}`,
    `<p style="font-size:13px;color:#71717A;">Subject: <strong>${safeSubj}</strong></p>
     <div style="margin:16px 0;padding:14px;border-radius:10px;background:#FAF8F5;border:1px solid #E4E4E7;font-size:14px;line-height:1.6;color:#18181B;">${safeBody}</div>
     <p style="font-size:12px;color:#71717A;">Ticket reference: ${safeNum}</p>`
  );
  const text = `Support Ticket ${params.ticketNumber} (${params.subject}):\n\n${params.replyMessage}`;
  return sendTransactionalEmail({
    restaurantId: params.restaurantId ?? null,
    to: params.to,
    subject: `[${params.ticketNumber}] ${params.subject}`,
    html,
    text,
    templateCode: 'support_ticket_reply',
    db: params.db,
  });
}
