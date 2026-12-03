import type {
  CredentialValidationResult,
  DnsRecordItem,
  DomainStatusResult,
  EmailProviderAdapter,
  NormalizedProviderError,
  ProviderSendRequest,
  ProviderSendResult,
} from './types';

export class ResendEmailAdapter implements EmailProviderAdapter {
  readonly providerType = 'resend' as const;
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey.trim();
  }

  normalizeError(err: unknown, httpStatus?: number): NormalizedProviderError {
    const rawMsg = err instanceof Error ? err.message : typeof err === 'string' ? err : 'Resend provider error';
    const status = httpStatus ?? 0;
    const retryable = status === 429 || status >= 500 || /timeout|network|fetch failed|econnreset/i.test(rawMsg);
    const permanent = status === 400 || status === 401 || status === 403 || status === 422;
    return {
      code: status ? `RESEND_${status}` : 'RESEND_ERROR',
      message: rawMsg.slice(0, 300),
      retryable,
      permanent: permanent && !retryable,
      httpStatus: status || undefined,
    };
  }

  async validateCredentials(): Promise<CredentialValidationResult> {
    if (!this.apiKey || !this.apiKey.startsWith('re_')) {
      return { valid: false, message: 'Resend API key must start with re_' };
    }
    try {
      const res = await fetch('https://api.resend.com/domains', {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.apiKey}` },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        return { valid: false, message: body.message || `Resend rejected API key (HTTP ${res.status})` };
      }
      const data = (await res.json().catch(() => ({}))) as { data?: Array<{ name: string; status: string }> };
      return {
        valid: true,
        message: 'Resend credentials validated successfully.',
        details: { domainCount: data.data?.length ?? 0 },
      };
    } catch (err) {
      return { valid: false, message: this.normalizeError(err).message };
    }
  }

  async getDomainStatus(domain: string, providerDomainId?: string | null): Promise<DomainStatusResult> {
    const cleanDomain = domain.trim().toLowerCase();
    try {
      const listRes = await fetch('https://api.resend.com/domains', {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.apiKey}` },
      });
      if (!listRes.ok) {
        return {
          status: 'pending',
          dnsRecords: defaultResendDnsPlaceholder(cleanDomain),
          message: `Unable to query Resend domains (HTTP ${listRes.status})`,
        };
      }
      const listJson = (await listRes.json().catch(() => ({}))) as {
        data?: Array<{
          id: string;
          name: string;
          status: string;
          records?: Array<{ record: string; name: string; type: string; ttl?: string; status?: string; value: string; priority?: number }>;
        }>;
      };
      let match = listJson.data?.find(
        (d) => (providerDomainId && d.id === providerDomainId) || d.name.toLowerCase() === cleanDomain
      );
      if (!match) {
        const createRes = await fetch('https://api.resend.com/domains', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: cleanDomain }),
        });
        if (createRes.ok) {
          match = (await createRes.json().catch(() => undefined)) as typeof match;
        }
      }
      if (!match) {
        return {
          status: 'pending',
          dnsRecords: defaultResendDnsPlaceholder(cleanDomain),
          message: 'Domain registered locally; configure DNS records in your DNS provider.',
        };
      }
      const records: DnsRecordItem[] = (match.records ?? []).map((r) => ({
        type: (r.type?.toUpperCase() === 'MX' ? 'MX' : r.type?.toUpperCase() === 'CNAME' ? 'CNAME' : 'TXT'),
        name: r.name,
        value: r.value,
        ttl: r.ttl,
        priority: r.priority,
        status: r.status === 'verified' ? 'verified' : r.status === 'failed' ? 'failed' : 'pending',
      }));
      const status = match.status === 'verified' ? 'verified' : match.status === 'failed' ? 'failed' : 'pending';
      return {
        status,
        providerDomainId: match.id,
        dnsRecords: records.length > 0 ? records : defaultResendDnsPlaceholder(cleanDomain),
      };
    } catch (err) {
      return {
        status: 'pending',
        dnsRecords: defaultResendDnsPlaceholder(cleanDomain),
        message: this.normalizeError(err).message,
      };
    }
  }

  async sendEmail(req: ProviderSendRequest): Promise<ProviderSendResult> {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: req.from,
          to: [req.to],
          reply_to: req.replyTo || undefined,
          subject: req.subject,
          html: req.html,
          text: req.text,
          headers: req.headers,
          tags: req.tags,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
        error?: { message?: string };
      };
      if (!resp.ok) {
        return {
          ok: false,
          provider: 'resend',
          error: this.normalizeError(new Error(json.message || json.error?.message || `Resend HTTP ${resp.status}`), resp.status),
        };
      }
      return {
        ok: true,
        provider: 'resend',
        messageId: json.id,
      };
    } catch (err) {
      return {
        ok: false,
        provider: 'resend',
        error: this.normalizeError(err),
      };
    }
  }

  async sendTestEmail(params: { from: string; to: string; replyTo?: string | null; shopName?: string }): Promise<ProviderSendResult> {
    return this.sendEmail({
      from: params.from,
      to: params.to,
      replyTo: params.replyTo,
      subject: `QRDine Email Provider Test — ${params.shopName || 'Your Restaurant'}`,
      html: `<div style="font-family:sans-serif;padding:20px;color:#18181b;"><h2>QRDine Provider Verification</h2><p>Your Resend email configuration for <strong>${params.shopName || 'QRDine'}</strong> is working properly.</p></div>`,
      text: `QRDine Provider Verification\n\nYour Resend email configuration for ${params.shopName || 'QRDine'} is working properly.`,
    });
  }
}

export function defaultResendDnsPlaceholder(domain: string): DnsRecordItem[] {
  return [
    { type: 'TXT', name: `resend._domainkey.${domain}`, value: 'p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQ... (retrieved from Resend)', status: 'pending' },
    { type: 'MX', name: `send.${domain}`, value: 'feedback-smtp.us-east-1.amazonses.com', priority: 10, status: 'pending' },
    { type: 'TXT', name: `send.${domain}`, value: 'v=spf1 include:amazonses.com ~all', status: 'pending' },
    { type: 'TXT', name: `_dmarc.${domain}`, value: 'v=DMARC1; p=none;', status: 'pending' },
  ];
}
