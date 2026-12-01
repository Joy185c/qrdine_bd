import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { writeAuditLog } from '@/lib/audit';
import { AlertStatusSchema } from '@/lib/security-center';

const UpdateAlertStatusSchema = z.object({
  status: AlertStatusSchema,
  assignedToUserId: z.string().uuid().nullable().optional(),
  investigationNotes: z.string().trim().max(1000).optional(),
  resolutionNotes: z.string().trim().max(1000).optional(),
  reason: z.string().trim().max(500).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin();
    const ip = getClientIp(req);
    checkRateLimit(`sa-alert-status:${ctx.userId}`, 30, 60_000, 'Too many alert status updates');

    const { id } = await context.params;
    const body = UpdateAlertStatusSchema.parse(await req.json());

    if ((body.status === 'resolved' || body.status === 'dismissed') && !(body.resolutionNotes || body.reason)) {
      throw new DomainError(
        'A meaningful resolution or dismissal reason is required.',
        400,
        'REASON_REQUIRED'
      );
    }

    const updated = await withPlatformContext(async (db) => {
      const { rows: existing } = await db.query<{
        id: string;
        status: string;
        assigned_to_user_id: string | null;
        acknowledged_at: string | null;
        acknowledged_by_user_id: string | null;
        resolved_at: string | null;
        resolved_by_user_id: string | null;
        investigation_notes: string | null;
        resolution_notes: string | null;
      }>(`SELECT * FROM security_alerts WHERE id = $1 LIMIT 1`, [id]);

      if (!existing[0]) {
        throw new DomainError('Security alert not found', 404, 'ALERT_NOT_FOUND');
      }

      const prev = existing[0];
      const nextAckAt =
        (body.status === 'acknowledged' || body.status === 'investigating') && !prev.acknowledged_at
          ? new Date().toISOString()
          : prev.acknowledged_at;
      const nextAckBy =
        (body.status === 'acknowledged' || body.status === 'investigating') && !prev.acknowledged_by_user_id
          ? ctx.userId
          : prev.acknowledged_by_user_id;

      const isTerminal = body.status === 'resolved' || body.status === 'dismissed';
      const nextResolvedAt = isTerminal ? new Date().toISOString() : null;
      const nextResolvedBy = isTerminal ? ctx.userId : null;

      await db.query(
        `UPDATE security_alerts
         SET status = $2,
             assigned_to_user_id = COALESCE($3, assigned_to_user_id),
             acknowledged_at = $4,
             acknowledged_by_user_id = $5,
             resolved_at = $6,
             resolved_by_user_id = $7,
             investigation_notes = COALESCE($8, investigation_notes),
             resolution_notes = COALESCE($9, resolution_notes),
             updated_at = NOW()
         WHERE id = $1`,
        [
          id,
          body.status,
          body.assignedToUserId ?? null,
          nextAckAt,
          nextAckBy,
          nextResolvedAt,
          nextResolvedBy,
          body.investigationNotes ?? null,
          body.resolutionNotes ?? body.reason ?? null,
        ]
      );

      await db.query(
        `INSERT INTO security_alert_history (alert_id, actor_user_id, from_status, to_status, note)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, ctx.userId, prev.status, body.status, body.resolutionNotes ?? body.investigationNotes ?? body.reason ?? null]
      );

      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'security_alert_status_updated',
        entityType: 'security_alert',
        entityId: id,
        reason: body.reason ?? body.resolutionNotes ?? `Changed status ${prev.status} -> ${body.status}`,
        beforeData: { status: prev.status },
        afterData: { status: body.status },
        ipAddress: ip,
      });

      const { rows: after } = await db.query(`SELECT * FROM security_alerts WHERE id = $1`, [id]);
      return after[0];
    });

    return NextResponse.json({ ok: true, alert: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
