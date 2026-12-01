import { NextRequest, NextResponse } from 'next/server';
import { requireTenantAuth } from '@/lib/auth/session';
import { realtimeBus, type RealtimeEventPayload } from '@/lib/realtime/bus';
import { handleApiError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['kds.operate']);
    const encoder = new TextEncoder();

    const stream = new ReadableStream({
      start(controller) {
        const send = (event: string, data: unknown) => {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            // stream closed
          }
        };

        send('connected', { restaurantId: ctx.restaurantId, timestamp: new Date().toISOString() });

        const unsubscribe = realtimeBus.subscribeRestaurant(
          ctx.restaurantId,
          (ev: RealtimeEventPayload) => {
            send('kds_event', ev);
          }
        );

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
            // already closed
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
  } catch (err) {
    return handleApiError(err);
  }
}
