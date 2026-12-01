import { NextRequest, NextResponse } from 'next/server';
import { env } from '@/lib/env';

/**
 * SSLCommerz browser redirect callback.
 * Per non-negotiable security rules: NEVER mark online payment paid based on redirect alone!
 * Simply redirects customer to their order tracking page, which reads authoritative DB state.
 */
async function handleRedirect(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get('token') ?? '';
  const status = searchParams.get('status') ?? 'pending';
  const target = token
    ? `${env.appUrl}/track/${encodeURIComponent(token)}?paymentRedirect=${encodeURIComponent(status)}`
    : `${env.appUrl}/`;
  return NextResponse.redirect(target, 303);
}

export async function GET(req: NextRequest) {
  return handleRedirect(req);
}

export async function POST(req: NextRequest) {
  return handleRedirect(req);
}
