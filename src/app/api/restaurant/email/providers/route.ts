import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { getTenantEmailQuotaSnapshot } from '@/lib/email/quota';
import { decryptProviderCredentials, encryptProviderCredentials, maskSecret } from '@/lib/email/providers/crypto';
import { ResendEmailAdapter } from '@/lib/email/providers/resend';
import { SmtpEmailAdapter } from '@/lib/email/providers/smtp';
import { MockEmailAdapter } from '@/lib/email/providers/mock';
import { writeAuditLog } from '@/lib/audit';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['settings.manage']);
    const providers = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows } = await db.query<{
        id: string;
        provider_type: 'resend' | 'smtp';
        display_label: string;
        sender_name: string;
        sender_address: string;
        sending_domain: string;
        reply_to_email: string | null;
        smtp_host: string | null;
        smtp_port: number | null;
        smtp_secure: boolean | null;
        smtp_username: string | null;
        verification_status: string;
        test_email_sent_at: string | null;
        test_email_verified_at: string | null;
        is_active: boolean;
        last_error: string | null;
        created_at: string;
      }>(
        `SELECT id, provider_type, display_label, sender_name, sender_address, sending_domain,
                reply_to_email, smtp_host, smtp_port, smtp_secure, smtp_username,
                verification_status, test_email_sent_at, test_email_verified_at,
                is_active, last_error, created_at
         FROM tenant_email_providers
         WHERE restaurant_id = $1
         ORDER BY created_at DESC`,
        [ctx.restaurantId]
      );
      return rows.map((r) => ({
        ...r,
        credentialsMasked: maskSecret('••••••••configured'),
      }));
    });
    return NextResponse.json({ providers });
  } catch (err) {
    return handleApiError(err);
  }
}

const ProviderActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save_provider'),
    providerType: z.enum(['resend', 'smtp']),
    displayLabel: z.string().min(2).max(80),
    senderName: z.string().min(2).max(100),
    senderAddress: z.string().email(),
    sendingDomain: z.string().min(3).max(120),
    replyToEmail: z.string().email().optional().nullable().or(z.literal('')),
    apiKey: z.string().optional(),
    smtpHost: z.string().optional(),
    smtpPort: z.number().int().min(1).max(65535).optional(),
    smtpSecure: z.boolean().optional(),
    smtpUsername: z.string().optional(),
    smtpPassword: z.string().optional(),
  }),
  z.object({
    action: z.literal('validate_and_dns'),
    providerId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('send_test'),
    providerId: z.string().uuid(),
    toEmail: z.string().email(),
  }),
  z.object({
    action: z.literal('activate'),
    providerId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('deactivate'),
    providerId: z.string().uuid(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['settings.manage']);
    const body = ProviderActionSchema.parse(await req.json());

    const result = await withTenantContext(ctx.restaurantId, async (db) => {
      const quota = await getTenantEmailQuotaSnapshot(db, ctx.restaurantId);
      if (!quota.allowOwnProvider && body.action !== 'deactivate') {
        throw new DomainError(
          'Shop-owned email provider (BYOP) requires the Premium Own Provider plan.',
          403,
          'BYOP_PLAN_REQUIRED'
        );
      }

      if (body.action === 'save_provider') {
        if (body.providerType === 'resend' && (!body.apiKey || body.apiKey.trim().length < 8)) {
          throw new DomainError('Resend API key is required.', 400, 'MISSING_API_KEY');
        }
        if (body.providerType === 'smtp' && (!body.smtpHost || !body.smtpPassword)) {
          throw new DomainError('SMTP host and password are required.', 400, 'MISSING_SMTP_CREDS');
        }

        const encrypted = encryptProviderCredentials(
          body.providerType === 'resend'
            ? { apiKey: body.apiKey!.trim() }
            : { password: body.smtpPassword! }
        );

        const { rows: [created] } = await db.query<{ id: string }>(
          `INSERT INTO tenant_email_providers (
             restaurant_id, provider_type, display_label, sender_name, sender_address,
             sending_domain, reply_to_email, smtp_host, smtp_port, smtp_secure, smtp_username,
             credentials_encrypted, verification_status, is_active
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'pending', FALSE)
           RETURNING id`,
          [
            ctx.restaurantId,
            body.providerType,
            body.displayLabel.trim(),
            body.senderName.trim(),
            body.senderAddress.trim().toLowerCase(),
            body.sendingDomain.trim().toLowerCase(),
            body.replyToEmail?.trim() || null,
            body.smtpHost?.trim() || null,
            body.smtpPort ?? 587,
            body.smtpSecure ?? true,
            body.smtpUsername?.trim() || null,
            encrypted,
          ]
        );

        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'email.own_provider_saved',
          entityType: 'tenant_email_providers',
          entityId: created.id,
          afterData: { providerType: body.providerType, domain: body.sendingDomain },
        });

        return { providerId: created.id, status: 'pending' };
      }

      const { rows: [prov] } = await db.query<{
        id: string;
        provider_type: 'resend' | 'smtp';
        sender_name: string;
        sender_address: string;
        sending_domain: string;
        reply_to_email: string | null;
        smtp_host: string | null;
        smtp_port: number | null;
        smtp_secure: boolean | null;
        smtp_username: string | null;
        credentials_encrypted: string;
        verification_status: string;
        test_email_verified_at: string | null;
      }>(
        `SELECT * FROM tenant_email_providers WHERE id = $1 AND restaurant_id = $2 LIMIT 1`,
        [body.providerId, ctx.restaurantId]
      );
      if (!prov) throw new DomainError('Provider not found for this shop.', 404, 'PROVIDER_NOT_FOUND');

      const creds = decryptProviderCredentials<{ apiKey?: string; password?: string }>(prov.credentials_encrypted);
      const adapter =
        prov.provider_type === 'resend'
          ? creds.apiKey?.startsWith('re_test_mock_')
            ? new MockEmailAdapter()
            : new ResendEmailAdapter(creds.apiKey ?? '')
          : prov.smtp_host === 'mock.smtp.local'
            ? new MockEmailAdapter()
            : new SmtpEmailAdapter({
                host: prov.smtp_host ?? '',
                port: prov.smtp_port ?? 587,
                secure: Boolean(prov.smtp_secure),
                user: prov.smtp_username ?? '',
                pass: creds.password ?? '',
              });

      if (body.action === 'validate_and_dns') {
        const val = await adapter.validateCredentials();
        const dom = await adapter.getDomainStatus(prov.sending_domain);

        const nextStatus = val.valid ? (dom.status === 'verified' || prov.provider_type === 'smtp' ? 'verified' : 'pending') : 'failed';
        await db.query(
          `UPDATE tenant_email_providers
           SET verification_status = $2, last_error = $3, updated_at = NOW()
           WHERE id = $1 AND restaurant_id = $4`,
          [prov.id, nextStatus, val.valid ? null : val.message, ctx.restaurantId]
        );

        await db.query(
          `INSERT INTO email_domain_records (restaurant_id, provider_id, scope, domain, provider_domain_id, dns_records, verification_status, last_checked_at)
           VALUES ($1, $2, 'shop_owned', $3, $4, $5::jsonb, $6, NOW())`,
          [
            ctx.restaurantId,
            prov.id,
            prov.sending_domain,
            dom.providerDomainId ?? null,
            JSON.stringify(dom.dnsRecords),
            dom.status,
          ]
        );

        return { valid: val.valid, message: val.message, domainStatus: dom.status, dnsRecords: dom.dnsRecords };
      }

      if (body.action === 'send_test') {
        const { rows: [rest] } = await db.query<{ name: string }>(`SELECT name FROM restaurants WHERE id = $1`, [ctx.restaurantId]);
        const sendRes = await adapter.sendTestEmail({
          from: `${prov.sender_name} <${prov.sender_address}>`,
          to: body.toEmail.trim().toLowerCase(),
          replyTo: prov.reply_to_email,
          shopName: rest?.name,
        });
        if (!sendRes.ok) {
          await db.query(
            `UPDATE tenant_email_providers SET last_error = $2, updated_at = NOW() WHERE id = $1`,
            [prov.id, sendRes.error?.message ?? 'Test email failed']
          );
          throw new DomainError(sendRes.error?.message ?? 'Test email failed', 400, 'TEST_EMAIL_FAILED');
        }
        await db.query(
          `UPDATE tenant_email_providers
           SET test_email_sent_at = NOW(), test_email_verified_at = NOW(), verification_status = 'verified', last_error = NULL, updated_at = NOW()
           WHERE id = $1 AND restaurant_id = $2`,
          [prov.id, ctx.restaurantId]
        );
        return { ok: true, messageId: sendRes.messageId };
      }

      if (body.action === 'activate') {
        if (prov.verification_status !== 'verified' && !prov.test_email_verified_at) {
          throw new DomainError('Validate credentials and send a successful test email before activating.', 400, 'PROVIDER_NOT_VERIFIED');
        }
        await db.query(`UPDATE tenant_email_providers SET is_active = FALSE WHERE restaurant_id = $1`, [ctx.restaurantId]);
        await db.query(
          `UPDATE tenant_email_providers SET is_active = TRUE, updated_at = NOW() WHERE id = $1 AND restaurant_id = $2`,
          [prov.id, ctx.restaurantId]
        );
        await db.query(
          `INSERT INTO tenant_email_settings (restaurant_id, service_mode, updated_at)
           VALUES ($1, 'premium_own_provider', NOW())
           ON CONFLICT (restaurant_id) DO UPDATE SET service_mode = 'premium_own_provider', updated_at = NOW()`,
          [ctx.restaurantId]
        );
        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'email.own_provider_activated',
          entityType: 'tenant_email_providers',
          entityId: prov.id,
        });
        return { ok: true, active: true };
      }

      // deactivate
      await db.query(
        `UPDATE tenant_email_providers SET is_active = FALSE, updated_at = NOW() WHERE id = $1 AND restaurant_id = $2`,
        [prov.id, ctx.restaurantId]
      );
      await db.query(
        `UPDATE tenant_email_settings SET service_mode = 'premium_managed', updated_at = NOW() WHERE restaurant_id = $1 AND service_mode = 'premium_own_provider'`,
        [ctx.restaurantId]
      );
      return { ok: true, active: false };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
