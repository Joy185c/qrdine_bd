import { NextRequest } from 'next/server';
import { DomainError } from '@/lib/api-helpers';

interface RateBucket {
  count: number;
  resetAt: number;
}

declare global {
  var __qrdineRateBuckets: Map<string, RateBucket> | undefined;
}

function getBucketMap(): Map<string, RateBucket> {
  if (!global.__qrdineRateBuckets) {
    global.__qrdineRateBuckets = new Map();
  }
  return global.__qrdineRateBuckets;
}

export function getClientIp(req: NextRequest): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  message = 'Too many requests. Please slow down and try again shortly.'
): { remaining: number; resetAt: number } {
  const map = getBucketMap();
  const now = Date.now();

  if (map.size > 5000) {
    for (const [k, v] of map.entries()) {
      if (v.resetAt <= now) map.delete(k);
    }
  }

  const existing = map.get(key);
  if (!existing || existing.resetAt <= now) {
    const next = { count: 1, resetAt: now + windowMs };
    map.set(key, next);
    return { remaining: limit - 1, resetAt: next.resetAt };
  }

  if (existing.count >= limit) {
    throw new DomainError(message, 429, 'RATE_LIMITED', {
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    });
  }

  existing.count += 1;
  return { remaining: Math.max(0, limit - existing.count), resetAt: existing.resetAt };
}

export function sanitizeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  // Allow relative paths (uploaded/served assets)
  if (trimmed.startsWith('/')) {
    // Reject anything that looks like a protocol-relative URL or XSS via path confusion
    if (trimmed.startsWith('//')) {
      throw new DomainError('Invalid image URL.', 400, 'INVALID_IMAGE_URL');
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    // Only allow HTTPS for external URLs — no http, no data, no javascript
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL — fall through to error
  }
  throw new DomainError(
    'Invalid image URL. Only relative paths or https:// URLs are allowed.',
    400,
    'INVALID_IMAGE_URL'
  );
}

export function validatePasswordStrength(password: string): void {
  if (password.length < 8 || password.length > 128) {
    throw new DomainError('Password must be 8–128 characters long.', 400, 'WEAK_PASSWORD');
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new DomainError('Password must contain at least one letter and one number.', 400, 'WEAK_PASSWORD');
  }
}
