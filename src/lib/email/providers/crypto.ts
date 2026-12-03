import crypto from 'crypto';
import { env } from '@/lib/env';

function getEncryptionKey(): Buffer {
  const raw = process.env.EMAIL_CREDENTIALS_KEY || env.authJwtSecret;
  return crypto.createHash('sha256').update(`qrdine-email-creds:${raw}`).digest();
}

export function encryptProviderCredentials(payload: Record<string, unknown>): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptProviderCredentials<T = Record<string, unknown>>(token: string): T {
  const parts = token.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted credential envelope');
  }
  const [, ivHex, tagHex, dataHex] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString('utf8')) as T;
}

export function maskSecret(secret: string | null | undefined): string {
  if (!secret) return '';
  if (secret.length <= 6) return '••••••';
  return `••••••••${secret.slice(-4)}`;
}
