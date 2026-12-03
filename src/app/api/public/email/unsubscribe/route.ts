import { NextRequest, NextResponse } from 'next/server';
import { withTenantContext } from '@/lib/db';
import { verifyUnsubscribeToken } from '@/lib/email/rules';

async function processUnsubscribe(token: string) {
  const verified = verifyUnsubscribeToken(token);
  if (!verified) {
    return { ok: false, error: 'Invalid or expired unsubscribe link.' };
  }

  await withTenantContext(verified.restaurantId, async (db) => {
    await db.query(
      `INSERT INTO email_suppressions (restaurant_id, email, reason, scope)
       VALUES ($1, $2, 'unsubscribed', 'tenant')
       ON CONFLICT (COALESCE(restaurant_id, '00000000-0000-0000-0000-000000000000'::uuid), LOWER(email), reason)
       DO NOTHING`,
      [verified.restaurantId, verified.email]
    );
    await db.query(
      `UPDATE customers SET marketing_opt_in = FALSE, updated_at = NOW()
       WHERE restaurant_id = $1 AND LOWER(email) = $2`,
      [verified.restaurantId, verified.email]
    );
  });

  return { ok: true, email: verified.email };
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') ?? '';
  const res = await processUnsubscribe(token);
  const html = res.ok
    ? `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:40px;text-align:center;background:#faf8f5;color:#18181b;">
        <div style="max-width:440px;margin:0 auto;background:#fff;padding:32px;border-radius:16px;border:1px solid #e4e4e7;">
          <h2 style="margin:0 0 8px;">Unsubscribed</h2>
          <p style="color:#52525b;font-size:14px;"><strong>${res.email}</strong> will no longer receive promotional marketing emails from this restaurant. Transactional payment and booking confirmations remain unaffected.</p>
        </div></body></html>`
    : `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:40px;text-align:center;background:#faf8f5;color:#18181b;">
        <div style="max-width:440px;margin:0 auto;background:#fff;padding:32px;border-radius:16px;border:1px solid #e4e4e7;">
          <h2 style="margin:0 0 8px;">Invalid Link</h2>
          <p style="color:#52525b;font-size:14px;">This unsubscribe link is invalid or malformed.</p>
        </div></body></html>`;
  return new NextResponse(html, {
    status: res.ok ? 200 : 400,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { token?: string };
  const token = body.token || req.nextUrl.searchParams.get('token') || '';
  const res = await processUnsubscribe(token);
  return NextResponse.json(res, { status: res.ok ? 200 : 400 });
}
