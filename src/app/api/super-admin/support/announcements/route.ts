import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';

export async function GET() {
  try {
    await requireSuperAdmin();
    const data = await withPlatformContext(async (db) => {
      const { rows: announcements } = await db.query(
        `SELECT a.*, u.email AS created_by_email,
                (SELECT COUNT(*)::int FROM announcement_reads ar WHERE ar.announcement_id = a.id) AS read_count
         FROM platform_announcements a
         LEFT JOIN users u ON u.id = a.created_by_user_id
         ORDER BY a.created_at DESC
         LIMIT 50`
      );
      return { announcements };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const CreateAnnouncementSchema = z.object({
  title: z.string().min(3).max(160),
  body: z.string().min(5).max(2000),
  targetScope: z.enum(['all', 'selected']).default('all'),
  targetRestaurantIds: z.array(z.string().uuid()).default([]),
  priority: z.enum(['info', 'warning', 'urgent']).default('info'),
  scheduledFor: z.string().optional(),
  isPublished: z.boolean().default(true),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = CreateAnnouncementSchema.parse(await req.json());

    const created = await withPlatformContext(async (db) => {
      const scheduledAt = body.scheduledFor ? new Date(body.scheduledFor) : new Date();
      const { rows: [ann] } = await db.query<{ id: string }>(
        `INSERT INTO platform_announcements (
           title, body, target_scope, target_restaurant_ids, priority, scheduled_for, is_published, created_by_user_id
         ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8) RETURNING *`,
        [
          body.title.trim(),
          body.body.trim(),
          body.targetScope,
          JSON.stringify(body.targetScope === 'selected' ? body.targetRestaurantIds : []),
          body.priority,
          scheduledAt,
          body.isPublished,
          ctx.userId,
        ]
      );

      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'super_admin.announcement_created',
        entityType: 'platform_announcement',
        entityId: ann.id,
        afterData: { title: body.title, targetScope: body.targetScope, priority: body.priority },
      });

      return ann;
    });

    return NextResponse.json({ ok: true, announcement: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchAnnouncementSchema = z.object({
  announcementId: z.string().uuid(),
  isPublished: z.boolean(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = PatchAnnouncementSchema.parse(await req.json());

    await withPlatformContext(async (db) => {
      await db.query(
        `UPDATE platform_announcements SET is_published = $1, updated_at = NOW() WHERE id = $2`,
        [body.isPublished, body.announcementId]
      );
      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'super_admin.announcement_toggled',
        entityType: 'platform_announcement',
        entityId: body.announcementId,
        afterData: { isPublished: body.isPublished },
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
