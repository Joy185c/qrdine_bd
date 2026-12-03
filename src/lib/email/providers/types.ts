export type EmailProviderType = 'resend' | 'smtp' | 'mock';

export interface DnsRecordItem {
  type: 'TXT' | 'CNAME' | 'MX';
  name: string;
  value: string;
  ttl?: string;
  priority?: number;
  status?: 'pending' | 'verified' | 'failed';
}

export interface ProviderSendRequest {
  from: string;
  to: string;
  replyTo?: string | null;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
}

export interface NormalizedProviderError {
  code: string;
  message: string;
  retryable: boolean;
  permanent: boolean;
  httpStatus?: number;
}

export interface ProviderSendResult {
  ok: boolean;
  provider: EmailProviderType;
  messageId?: string;
  error?: NormalizedProviderError;
}

export interface CredentialValidationResult {
  valid: boolean;
  message: string;
  details?: Record<string, unknown>;
}

export interface DomainStatusResult {
  status: 'pending' | 'verified' | 'failed';
  providerDomainId?: string;
  dnsRecords: DnsRecordItem[];
  message?: string;
}

export interface EmailProviderAdapter {
  readonly providerType: EmailProviderType;
  validateCredentials(): Promise<CredentialValidationResult>;
  getDomainStatus(domain: string, providerDomainId?: string | null): Promise<DomainStatusResult>;
  sendEmail(req: ProviderSendRequest): Promise<ProviderSendResult>;
  sendTestEmail(params: { from: string; to: string; replyTo?: string | null; shopName?: string }): Promise<ProviderSendResult>;
  normalizeError(err: unknown, httpStatus?: number): NormalizedProviderError;
}
