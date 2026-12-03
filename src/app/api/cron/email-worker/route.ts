import { NextRequest, NextResponse } from 'next/server';
import { withPlatformContext } from '@/lib/db';
import { processEmailQueueBatch } from '@/lib/email/queue';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { requireSuperAdmin } from '@/lib/auth/session';

export async function POST(req: NextRequest) {
  try {
    const cronSecret = process.env.EMAIL_WORKER_SECRET || process.env.CRON_SECRET;
    const authHeader = req.headers.get('authorization');
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (cronSecret && bearer === cronSecret) {
      // Authorized via worker secret
    } else if (!bearer) {
      await requireSuperAdmin();
    } else {
      throw new DomainError('Unauthorized worker invocation', 401, 'UNAUTHORIZED');
    }

    const body = (await req.json().catch(() => ({}))) as { batchSize?: number };
    const result = await withPlatformContext(async (db) => {
      return processEmailQueueBatch(db, { batchSize: body.batchSize ?? 50 });
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
