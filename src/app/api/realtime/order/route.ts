import { NextRequest, NextResponse } from 'next/server';
import { withPublicContext } from '@/lib/db';
import { hmacSha256 } from '@/lib/utils';
import { env } from '@/lib/env';
import { realtimeBus, type RealtimeEventPayload } from '@/lib/realtime/bus';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token');
  if (!token) {
    return NextResponse.json({ error: 'Missing token' }, { status: 400 });
  }

  const tokenHash = hmacSha256(env.orderTokenSecret, token);
  const auth = await withPublicContext(async (db) => {
    const { rows } = await db.query<{ order_id: string; expires_at: string }>(
      `SELECT order_id, expires_at FROM resolve_order_access_token($1)`,
      [tokenHash]
    );
    return rows[0] ?? null;
  });

  if (!auth || new Date(auth.expires_at) < new Date()) {
    return NextResponse.json({ error: 'Invalid or expired order token' }, { status: 404 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // ignore
        }
      };

      send('connected', { orderId: auth.order_id, timestamp: new Date().toISOString() });

      const unsubscribe = realtimeBus.subscribeOrder(auth.order_id, (ev: RealtimeEventPayload) => {
        send('order_event', ev);
      });

      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: heartbeat\n\n`));
        } catch {
          clearInterval(heartbeat);
        }
      }, 20000);

      req.signal.addEventListener('abort', () => {
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // ignore
        }
      });
    },
  });

  return new NextResponse(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
