import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['orders.read']);
    const announcements = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows } = await db.query(
        `SELECT a.id, a.title, a.body, a.priority, a.scheduled_for, a.created_at,
                (SELECT ar.acknowledged_at FROM announcement_reads ar WHERE ar.announcement_id = a.id AND ar.restaurant_id = $1 LIMIT 1) AS acknowledged_at
         FROM platform_announcements a
         WHERE a.is_published = TRUE AND a.scheduled_for <= NOW()
           AND (a.target_scope = 'all' OR a.target_restaurant_ids @> to_jsonb($1::text))
         ORDER BY a.scheduled_for DESC LIMIT 10`,
        [ctx.restaurantId]
      );
      return rows;
    });
    return NextResponse.json({ announcements });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['orders.read']);
    const { announcementId } = z.object({ announcementId: z.string().uuid() }).parse(await req.json());

    await withTenantContext(ctx.restaurantId, async (db) => {
      await db.query(
        `INSERT INTO announcement_reads (announcement_id, restaurant_id, read_by_user_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (announcement_id, restaurant_id) DO NOTHING`,
        [announcementId, ctx.restaurantId, ctx.userId]
      );
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
