import crypto from 'crypto';
import type {
  CredentialValidationResult,
  DomainStatusResult,
  EmailProviderAdapter,
  NormalizedProviderError,
  ProviderSendRequest,
  ProviderSendResult,
} from './types';

/**
 * Deterministic test/staging adapter used when external provider credentials
 * are not configured in local/CI environments. Never claims real external delivery.
 */
export class MockEmailAdapter implements EmailProviderAdapter {
  readonly providerType = 'mock' as const;
  private readonly simulateFailure: boolean;

  constructor(options?: { simulateFailure?: boolean }) {
    this.simulateFailure = Boolean(options?.simulateFailure);
  }

  normalizeError(err: unknown): NormalizedProviderError {
    const msg = err instanceof Error ? err.message : 'Mock provider error';
    return {
      code: 'MOCK_ERROR',
      message: msg,
      retryable: true,
      permanent: false,
    };
  }

  async validateCredentials(): Promise<CredentialValidationResult> {
    return {
      valid: !this.simulateFailure,
      message: this.simulateFailure ? 'Mock validation failure' : 'Mock adapter ready (staging/local simulation).',
    };
  }

  async getDomainStatus(domain: string): Promise<DomainStatusResult> {
    const clean = domain.trim().toLowerCase();
    return {
      status: 'pending',
      providerDomainId: `mock_dom_${clean}`,
      dnsRecords: [
        { type: 'TXT', name: `resend._domainkey.${clean}`, value: 'p=MOCK_DKIM_KEY_PLACEHOLDER', status: 'pending' },
        { type: 'TXT', name: `send.${clean}`, value: 'v=spf1 include:amazonses.com ~all', status: 'pending' },
        { type: 'TXT', name: `_dmarc.${clean}`, value: 'v=DMARC1; p=none;', status: 'pending' },
      ],
      message: 'Mock DNS records generated for staging verification (real DNS verification requires live Resend credentials).',
    };
  }

  async sendEmail(_req: ProviderSendRequest): Promise<ProviderSendResult> {
    if (this.simulateFailure) {
      return {
        ok: false,
        provider: 'mock',
        error: {
          code: 'MOCK_SIMULATED_OUTAGE',
          message: 'Simulated provider outage for retry testing',
          retryable: true,
          permanent: false,
        },
      };
    }
    return {
      ok: true,
      provider: 'mock',
      messageId: `mock_${crypto.randomUUID()}`,
    };
  }

  async sendTestEmail(params: { from: string; to: string; replyTo?: string | null; shopName?: string }): Promise<ProviderSendResult> {
    return this.sendEmail({
      from: params.from,
      to: params.to,
      replyTo: params.replyTo,
      subject: `QRDine Test (Simulated) — ${params.shopName || 'Restaurant'}`,
      html: '<p>Simulated test email</p>',
      text: 'Simulated test email',
    });
  }
}
