import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getPublicMaintenanceState } from '@/lib/platform-config';

const CSRF_EXEMPT_PREFIXES = [
  '/api/payments/sslcommerz/webhook',
  '/api/payments/sslcommerz/callback',
];

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const CUSTOMER_PAGE_PREFIXES = ['/r/', '/q/', '/track/', '/customer'];
const CUSTOMER_API_PREFIXES = ['/api/public/'];

function isCustomerPage(pathname: string): boolean {
  return CUSTOMER_PAGE_PREFIXES.some((p) => pathname === p || pathname.startsWith(p));
}

function isCustomerApi(pathname: string): boolean {
  return CUSTOMER_API_PREFIXES.some((p) => pathname.startsWith(p));
}

export async function proxy(request: NextRequest) {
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

  // Server-side maintenance mode enforcement for customer-facing routes only
  // Essential routes (/super-admin, /login, /maintenance, /api/auth/*, /api/super-admin/*, /api/health, /api/payments/sslcommerz/*) remain accessible
  if (isCustomerPage(pathname) || isCustomerApi(pathname)) {
    const maint = await getPublicMaintenanceState();
    if (maint.maintenance_mode) {
      if (isCustomerApi(pathname)) {
        return NextResponse.json(
          {
            error: maint.maintenance_message || 'Platform is currently under maintenance.',
            code: 'MAINTENANCE_MODE',
            scheduledEnd: maint.maintenance_scheduled_end,
          },
          { status: 503 }
        );
      }
      const maintUrl = new URL('/maintenance', request.url);
      return NextResponse.redirect(maintUrl);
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
