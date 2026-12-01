import { describe, it, expect } from 'vitest';
import { checkRateLimit, getClientIp, sanitizeImageUrl, validatePasswordStrength } from '@/lib/security';
import { NextRequest } from 'next/server';

describe('Security Helpers', () => {
  describe('validatePasswordStrength', () => {
    it('accepts strong password', () => {
      expect(() => validatePasswordStrength('SecurePass1')).not.toThrow();
      expect(() => validatePasswordStrength('MyP@ssw0rd')).not.toThrow();
    });

    it('rejects too short', () => {
      expect(() => validatePasswordStrength('Ab1')).toThrow();
    });

    it('rejects no letters', () => {
      expect(() => validatePasswordStrength('12345678')).toThrow();
    });

    it('rejects no numbers', () => {
      expect(() => validatePasswordStrength('OnlyLetters')).toThrow();
    });

    it('rejects too long', () => {
      expect(() => validatePasswordStrength('A1' + 'x'.repeat(130))).toThrow();
    });
  });

  describe('sanitizeImageUrl', () => {
    it('allows relative URLs', () => {
      expect(sanitizeImageUrl('/images/burger.jpg')).toBe('/images/burger.jpg');
    });

    it('allows https URLs', () => {
      const url = 'https://cdn.example.com/food/item.png';
      expect(sanitizeImageUrl(url)).toBe(url);
    });

    it('rejects javascript: protocol', () => {
      expect(() => sanitizeImageUrl('javascript:alert(1)')).toThrow();
    });

    it('rejects data: protocol', () => {
      expect(() => sanitizeImageUrl('data:text/html,<script>alert(1)</script>')).toThrow();
    });

    it('rejects http: (non-secure)', () => {
      expect(() => sanitizeImageUrl('http://evil.com/xss.png')).toThrow();
    });

    it('handles null/empty gracefully', () => {
      expect(sanitizeImageUrl(null)).toBeNull();
      expect(sanitizeImageUrl(undefined)).toBeNull();
      expect(sanitizeImageUrl('')).toBeNull();
    });
  });

  describe('getClientIp', () => {
    it('extracts first IP from x-forwarded-for', () => {
      const req = new NextRequest('http://localhost/api/test', {
        headers: { 'x-forwarded-for': '1.2.3.4, 10.0.0.1' },
      });
      expect(getClientIp(req)).toBe('1.2.3.4');
    });

    it('falls back to x-real-ip', () => {
      const req = new NextRequest('http://localhost/api/test', {
        headers: { 'x-real-ip': '5.6.7.8' },
      });
      expect(getClientIp(req)).toBe('5.6.7.8');
    });

    it('falls back to unknown when no IP headers', () => {
      const req = new NextRequest('http://localhost/api/test');
      expect(getClientIp(req)).toBe('unknown');
    });
  });

  describe('checkRateLimit', () => {
    it('allows requests within limit', () => {
      const key = `test:ratelimit:${Date.now()}:a`;
      expect(() => checkRateLimit(key, 5, 60_000)).not.toThrow();
      expect(() => checkRateLimit(key, 5, 60_000)).not.toThrow();
      expect(() => checkRateLimit(key, 5, 60_000)).not.toThrow();
    });

    it('blocks after limit exceeded', () => {
      const key = `test:ratelimit:${Date.now()}:b`;
      for (let i = 0; i < 3; i++) checkRateLimit(key, 3, 60_000);
      expect(() => checkRateLimit(key, 3, 60_000)).toThrow();
    });

    it('uses custom error message', () => {
      const key = `test:ratelimit:${Date.now()}:c`;
      for (let i = 0; i < 2; i++) checkRateLimit(key, 2, 60_000);
      expect(() => checkRateLimit(key, 2, 60_000, 'Custom error msg')).toThrow('Custom error msg');
    });

    it('resets after window expires', async () => {
      const key = `test:ratelimit:${Date.now()}:d`;
      // Use 1ms window — will expire immediately
      for (let i = 0; i < 2; i++) checkRateLimit(key, 2, 1);
      await new Promise((r) => setTimeout(r, 5));
      // After window, should not throw
      expect(() => checkRateLimit(key, 2, 1)).not.toThrow();
    });
  });
});
