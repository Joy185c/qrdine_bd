import nodemailer from 'nodemailer';
import type {
  CredentialValidationResult,
  DomainStatusResult,
  EmailProviderAdapter,
  NormalizedProviderError,
  ProviderSendRequest,
  ProviderSendResult,
} from './types';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}

export class SmtpEmailAdapter implements EmailProviderAdapter {
  readonly providerType = 'smtp' as const;
  private readonly cfg: SmtpConfig;

  constructor(cfg: SmtpConfig) {
    this.cfg = cfg;
  }

  private createTransport() {
    return nodemailer.createTransport({
      host: this.cfg.host,
      port: this.cfg.port,
      secure: this.cfg.secure,
      auth: this.cfg.user ? { user: this.cfg.user, pass: this.cfg.pass } : undefined,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
    });
  }

  normalizeError(err: unknown): NormalizedProviderError {
    const msg = err instanceof Error ? err.message : 'SMTP delivery error';
    const codeMatch = (err as { responseCode?: number; code?: string })?.responseCode;
    const retryable = !codeMatch || codeMatch >= 400 && codeMatch < 500 || /timeout|econn|etimedout/i.test(msg);
    const permanent = Boolean(codeMatch && codeMatch >= 500) || /invalid login|auth/i.test(msg);
    return {
      code: codeMatch ? `SMTP_${codeMatch}` : 'SMTP_ERROR',
      message: msg.slice(0, 300),
      retryable: retryable && !permanent,
      permanent,
    };
  }

  async validateCredentials(): Promise<CredentialValidationResult> {
    if (!this.cfg.host || !this.cfg.port) {
      return { valid: false, message: 'SMTP host and port are required.' };
    }
    try {
      const transporter = this.createTransport();
      await transporter.verify();
      return { valid: true, message: 'SMTP connection and authentication verified.' };
    } catch (err) {
      return { valid: false, message: this.normalizeError(err).message };
    }
  }

  async getDomainStatus(domain: string): Promise<DomainStatusResult> {
    const cleanDomain = domain.trim().toLowerCase();
    return {
      status: 'pending',
      dnsRecords: [
        { type: 'TXT', name: cleanDomain, value: 'v=spf1 include:_spf.your-smtp-provider.com ~all', status: 'pending' },
        { type: 'TXT', name: `_dmarc.${cleanDomain}`, value: 'v=DMARC1; p=quarantine;', status: 'pending' },
      ],
      message: 'SMTP providers require SPF, DKIM, and DMARC records configured at your DNS host.',
    };
  }

  async sendEmail(req: ProviderSendRequest): Promise<ProviderSendResult> {
    try {
      const transporter = this.createTransport();
      const info = await transporter.sendMail({
        from: req.from,
        to: req.to,
        replyTo: req.replyTo || undefined,
        subject: req.subject,
        html: req.html,
        text: req.text,
        headers: req.headers,
      });
      return {
        ok: true,
        provider: 'smtp',
        messageId: info.messageId,
      };
    } catch (err) {
      return {
        ok: false,
        provider: 'smtp',
        error: this.normalizeError(err),
      };
    }
  }

  async sendTestEmail(params: { from: string; to: string; replyTo?: string | null; shopName?: string }): Promise<ProviderSendResult> {
    return this.sendEmail({
      from: params.from,
      to: params.to,
      replyTo: params.replyTo,
      subject: `QRDine SMTP Test — ${params.shopName || 'Your Restaurant'}`,
      html: `<div style="font-family:sans-serif;padding:20px;color:#18181b;"><h2>QRDine SMTP Verification</h2><p>Your custom SMTP configuration for <strong>${params.shopName || 'QRDine'}</strong> succeeded.</p></div>`,
      text: `QRDine SMTP Verification\n\nYour custom SMTP configuration for ${params.shopName || 'QRDine'} succeeded.`,
    });
  }
}
