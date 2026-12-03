import { NextRequest, NextResponse } from 'next/server';
import { withPlatformContextNoBootstrap } from '@/lib/db';
import { requireSuperAdmin } from '@/lib/auth/session';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { processEmailQueueBatch } from '@/lib/email/queue';

export async function POST(req: NextRequest) {
  try {
    const cronSecret = process.env.EMAIL_WORKER_CRON_SECRET || process.env.CRON_SECRET || '';
    const authHeader = req.headers.get('authorization') ?? '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (cronSecret && bearer === cronSecret) {
      // Authorized via cron secret
    } else if (!bearer) {
      await requireSuperAdmin();
    } else {
      throw new DomainError('Invalid worker authorization token', 401, 'UNAUTHORIZED');
    }

    const result = await withPlatformContextNoBootstrap(async (db) => {
      return processEmailQueueBatch(db, { batchSize: 50 });
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
