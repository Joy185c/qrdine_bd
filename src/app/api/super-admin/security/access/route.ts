import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { writeAuditLog } from '@/lib/audit';
import { recordSecurityEvent } from '@/lib/security-center';

const AccessActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('revoke_user_sessions'),
    userId: z.string().uuid(),
    reason: z.string().trim().min(3).max(300),
  }),
  z.object({
    action: z.literal('revoke_support_grant'),
    grantId: z.string().uuid(),
    reason: z.string().trim().min(3).max(300),
  }),
  z.object({
    action: z.literal('unlock_user'),
    userId: z.string().uuid(),
    reason: z.string().trim().min(3).max(300),
  }),
]);

export async function GET() {
  try {
    await requireSuperAdmin();

    const data = await withPlatformContext(async (db) => {
      const { rows: superAdmins } = await db.query(
        `SELECT u.id, u.email, up.full_name, u.is_active, u.totp_enabled,
                u.failed_login_attempts, u.locked_until, u.last_login_at, u.created_at,
                (SELECT COUNT(*)::int FROM user_sessions us
                 WHERE us.user_id = u.id AND us.revoked_at IS NULL AND us.expires_at > NOW()) AS active_sessions
         FROM users u
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE u.is_super_admin = TRUE
         ORDER BY u.created_at ASC`
      );

      const { rows: supportGrants } = await db.query(
        `SELECT sg.id, sg.restaurant_id, r.name AS restaurant_name,
                sg.granted_to_user_id, gu.email AS granted_to_email,
                sg.granted_by_user_id, gb.email AS granted_by_email,
                sg.reason, sg.expires_at, sg.revoked_at, sg.created_at
         FROM support_access_grants sg
         JOIN restaurants r ON r.id = sg.restaurant_id
         JOIN users gu ON gu.id = sg.granted_to_user_id
         JOIN users gb ON gb.id = sg.granted_by_user_id
         ORDER BY sg.created_at DESC
         LIMIT 50`
      );

      const { rows: lockedUsers } = await db.query(
        `SELECT u.id, u.email, up.full_name, u.is_super_admin, u.is_active,
                u.failed_login_attempts, u.locked_until, u.last_login_at
         FROM users u
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE (u.locked_until IS NOT NULL AND u.locked_until > NOW())
            OR u.failed_login_attempts > 0
         ORDER BY u.failed_login_attempts DESC
         LIMIT 30`
      );

      const { rows: tenantOverview } = await db.query(
        `SELECT r.id, r.name, r.slug, r.onboarding_status, r.operational_status,
                COUNT(rm.id) FILTER (WHERE rm.status = 'active')::int AS active_staff_count,
                COUNT(rm.id) FILTER (WHERE rm.status = 'disabled')::int AS disabled_staff_count,
                (SELECT COUNT(*)::int FROM user_sessions us
                 JOIN restaurant_memberships rm2 ON rm2.user_id = us.user_id
                 WHERE rm2.restaurant_id = r.id AND us.revoked_at IS NULL AND us.expires_at > NOW()) AS active_sessions
         FROM restaurants r
         LEFT JOIN restaurant_memberships rm ON rm.restaurant_id = r.id
         GROUP BY r.id
         ORDER BY r.created_at DESC
         LIMIT 50`
      );

      return { superAdmins, supportGrants, lockedUsers, tenantOverview };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const ip = getClientIp(req);
    checkRateLimit(`sa-access:${ctx.userId}`, 25, 60_000, 'Too many access management actions');

    const body = AccessActionSchema.parse(await req.json());

    await withPlatformContext(async (db) => {
      if (body.action === 'revoke_user_sessions') {
        const res = await db.query(
          `UPDATE user_sessions SET revoked_at = NOW()
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [body.userId]
        );
        await writeAuditLog(db, {
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'security_sessions_revoked',
          entityType: 'user',
          entityId: body.userId,
          reason: body.reason,
          afterData: { revokedCount: res.rowCount ?? 0 },
          ipAddress: ip,
        });
        await recordSecurityEvent(
          {
            category: 'privileged_access',
            eventType: 'auth.sessions_revoked',
            severity: 'medium',
            actorUserId: ctx.userId,
            ipAddress: ip,
            source: '/api/super-admin/security/access',
            summary: `Revoked active sessions for user ${body.userId}: ${body.reason}`,
            metadata: { targetUserId: body.userId, revokedCount: res.rowCount ?? 0 },
          },
          db
        );
      } else if (body.action === 'revoke_support_grant') {
        const { rows } = await db.query<{ restaurant_id: string }>(
          `UPDATE support_access_grants SET revoked_at = NOW()
           WHERE id = $1 AND revoked_at IS NULL
           RETURNING restaurant_id`,
          [body.grantId]
        );
        if (!rows[0]) throw new DomainError('Active support grant not found', 404, 'GRANT_NOT_FOUND');
        await writeAuditLog(db, {
          restaurantId: rows[0].restaurant_id,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'support_access_revoked',
          entityType: 'support_access_grant',
          entityId: body.grantId,
          reason: body.reason,
          ipAddress: ip,
        });
      } else if (body.action === 'unlock_user') {
        await db.query(
          `UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = $1`,
          [body.userId]
        );
        await writeAuditLog(db, {
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'security_user_unlocked',
          entityType: 'user',
          entityId: body.userId,
          reason: body.reason,
          ipAddress: ip,
        });
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
