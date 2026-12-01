import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { writeAuditLog } from '@/lib/audit';
import { getPlatformSettings } from '@/lib/platform-config';

const MaintenanceUpdateSchema = z.object({
  maintenance_mode: z.boolean(),
  maintenance_message: z.string().trim().min(5).max(500),
  maintenance_reason: z.string().trim().max(300).nullable().optional(),
  maintenance_scheduled_end: z.string().datetime().nullable().optional().or(z.literal('')),
  emergency_notice: z.string().trim().max(500).nullable().optional(),
  read_only_mode: z.boolean().optional(),
  confirm: z.boolean().optional(),
});

export async function GET() {
  try {
    await requireSuperAdmin();
    const settings = await getPlatformSettings();
    return NextResponse.json({
      maintenance: {
        maintenance_mode: settings.maintenance_mode,
        maintenance_message: settings.maintenance_message,
        maintenance_reason: settings.maintenance_reason,
        maintenance_started_at: settings.maintenance_started_at,
        maintenance_scheduled_end: settings.maintenance_scheduled_end,
        emergency_notice: settings.emergency_notice,
        read_only_mode: settings.read_only_mode,
        updated_at: settings.updated_at,
        updated_by_email: settings.updated_by_email ?? null,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const ip = getClientIp(req);
    checkRateLimit(`sa-maintenance:${ctx.userId}`, 15, 60_000, 'Too many maintenance toggles');

    const body = MaintenanceUpdateSchema.parse(await req.json());

    const updated = await withPlatformContext(async (db) => {
      const before = await getPlatformSettings(db);

      if (body.maintenance_mode && !before.maintenance_mode && body.confirm !== true) {
        throw new DomainError(
          'Explicit confirmation is required to activate platform maintenance mode.',
          400,
          'CONFIRMATION_REQUIRED'
        );
      }

      const scheduledEnd =
        body.maintenance_scheduled_end && body.maintenance_scheduled_end !== ''
          ? body.maintenance_scheduled_end
          : null;
      const startedAt =
        body.maintenance_mode && !before.maintenance_mode
          ? new Date().toISOString()
          : body.maintenance_mode
            ? before.maintenance_started_at
            : null;

      await db.query(
        `UPDATE platform_settings
         SET maintenance_mode = $1,
             maintenance_message = $2,
             maintenance_reason = $3,
             maintenance_started_at = $4,
             maintenance_scheduled_end = $5,
             emergency_notice = $6,
             read_only_mode = $7,
             updated_by_user_id = $8,
             updated_at = NOW()
         WHERE id = 'global'`,
        [
          body.maintenance_mode,
          body.maintenance_message,
          body.maintenance_reason || null,
          startedAt,
          scheduledEnd,
          body.emergency_notice || null,
          body.read_only_mode ?? before.read_only_mode,
          ctx.userId,
        ]
      );

      const after = await getPlatformSettings(db);

      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: body.maintenance_mode ? 'platform_maintenance_enabled' : 'platform_maintenance_updated',
        entityType: 'platform_maintenance',
        entityId: 'global',
        reason: body.maintenance_reason || (body.maintenance_mode ? 'Maintenance activated' : 'Maintenance updated/disabled'),
        beforeData: {
          maintenance_mode: before.maintenance_mode,
          read_only_mode: before.read_only_mode,
          maintenance_message: before.maintenance_message,
          emergency_notice: before.emergency_notice,
        },
        afterData: {
          maintenance_mode: after.maintenance_mode,
          read_only_mode: after.read_only_mode,
          maintenance_message: after.maintenance_message,
          emergency_notice: after.emergency_notice,
        },
        ipAddress: ip,
      });

      return after;
    });

    return NextResponse.json({
      ok: true,
      maintenance: {
        maintenance_mode: updated.maintenance_mode,
        maintenance_message: updated.maintenance_message,
        maintenance_reason: updated.maintenance_reason,
        maintenance_started_at: updated.maintenance_started_at,
        maintenance_scheduled_end: updated.maintenance_scheduled_end,
        emergency_notice: updated.emergency_notice,
        read_only_mode: updated.read_only_mode,
        updated_at: updated.updated_at,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
