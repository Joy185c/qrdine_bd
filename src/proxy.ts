import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const CSRF_EXEMPT_PREFIXES = [
  '/api/payments/sslcommerz/webhook',
  '/api/payments/sslcommerz/callback',
];

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Same-origin CSRF defense for browser state-changing API requests
  if (pathname.startsWith('/api/') && MUTATING_METHODS.has(request.method)) {
    const isExempt = CSRF_EXEMPT_PREFIXES.some((prefix) => pathname.startsWith(prefix));
    if (!isExempt) {
      const origin = request.headers.get('origin');
      const host = request.headers.get('host');
      if (origin && host) {
        try {
          const originHost = new URL(origin).host;
          if (originHost !== host) {
            return NextResponse.json(
              { error: 'Cross-origin state-changing request rejected', code: 'CSRF_ORIGIN_MISMATCH' },
              { status: 403 }
            );
          }
        } catch {
          return NextResponse.json({ error: 'Invalid Origin header', code: 'INVALID_ORIGIN' }, { status: 403 });
        }
      }
      const secFetchSite = request.headers.get('sec-fetch-site');
      if (secFetchSite === 'cross-site') {
        return NextResponse.json(
          { error: 'Cross-site mutation blocked', code: 'CSRF_CROSS_SITE' },
          { status: 403 }
        );
      }
    }
  }

  const response = NextResponse.next();
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
