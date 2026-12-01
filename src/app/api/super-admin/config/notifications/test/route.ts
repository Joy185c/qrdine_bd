import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { writeAuditLog } from '@/lib/audit';
import { getEmailProviderStatus, sendTransactionalEmail } from '@/lib/email/mailer';
import { getPlatformSettings } from '@/lib/platform-config';

const TestEmailSchema = z.object({
  recipientEmail: z.string().trim().email().max(160),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const ip = getClientIp(req);
    checkRateLimit(`sa-test-email:${ctx.userId}`, 5, 300_000, 'Test email rate limit exceeded');

    const { recipientEmail } = TestEmailSchema.parse(await req.json());
    const providerStatus = getEmailProviderStatus();
    if (!providerStatus.configured) {
      throw new DomainError(
        'Cannot send test email: no email provider (RESEND_API_KEY or SMTP_HOST) is configured.',
        422,
        'EMAIL_PROVIDER_UNCONFIGURED'
      );
    }

    const settings = await getPlatformSettings();
    if (!settings.email_enabled || settings.email_provider === 'disabled') {
      throw new DomainError(
        'Email delivery is currently disabled in Platform Configuration.',
        422,
        'EMAIL_DISABLED'
      );
    }

    const result = await sendTransactionalEmail({
      to: recipientEmail,
      subject: `${settings.platform_name} — Configuration Test Email`,
      html: `<p>This is a live configuration verification email from <strong>${settings.platform_name}</strong>.</p>`,
      text: `This is a live configuration verification email from ${settings.platform_name}.`,
      templateCode: 'platform_config_test',
    });

    await withPlatformContext(async (db) => {
      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'platform_test_email_sent',
        entityType: 'platform_settings',
        entityId: 'global',
        reason: `Test email to ${recipientEmail}: ${result.ok ? 'sent' : result.error ?? 'failed'}`,
        afterData: {
          recipientEmail,
          ok: result.ok,
          provider: result.provider,
          messageId: result.messageId ?? null,
        },
        ipAddress: ip,
      });
    });

    if (!result.ok) {
      throw new DomainError(result.error || 'Email delivery failed', 502, 'EMAIL_DELIVERY_FAILED');
    }

    return NextResponse.json({
      ok: true,
      provider: result.provider,
      messageId: result.messageId ?? null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
