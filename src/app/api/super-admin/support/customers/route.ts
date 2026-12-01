import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const userId = req.nextUrl.searchParams.get('userId')?.trim() ?? '';
    const search = (req.nextUrl.searchParams.get('search') ?? '').trim().toLowerCase();
    const status = (req.nextUrl.searchParams.get('status') ?? '').trim();
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 50) || 50));
    const offset = (page - 1) * limit;

    const data = await withPlatformContext(async (db) => {
      if (userId) {
        if (!z.string().uuid().safeParse(userId).success) {
          throw new DomainError('Invalid userId', 400, 'INVALID_ID');
        }
        const { rows: uRows } = await db.query(
          `SELECT u.id, u.email, u.phone, u.is_super_admin, u.is_active, u.totp_enabled,
                  u.email_verified_at, u.failed_login_attempts, u.locked_until, u.last_login_at, u.created_at,
                  up.full_name
           FROM users u
           LEFT JOIN user_profiles up ON up.user_id = u.id
           WHERE u.id = $1 LIMIT 1`,
          [userId]
        );
        if (uRows.length === 0) throw new DomainError('User not found', 404, 'USER_NOT_FOUND');

        const { rows: restaurants } = await db.query(
          `SELECT r.id, r.name, r.slug, r.onboarding_status, r.operational_status,
                  m.role_code, m.status AS membership_status,
                  sp.name AS plan_name, s.status AS subscription_status,
                  (SELECT COUNT(*)::int FROM restaurant_branches b WHERE b.restaurant_id = r.id AND b.is_active = TRUE) AS active_branches
           FROM restaurant_memberships m
           JOIN restaurants r ON r.id = m.restaurant_id
           LEFT JOIN LATERAL (
             SELECT * FROM subscriptions sub WHERE sub.restaurant_id = r.id ORDER BY sub.created_at DESC LIMIT 1
           ) s ON TRUE
           LEFT JOIN plan_versions pv ON pv.id = s.plan_version_id
           LEFT JOIN subscription_plans sp ON sp.id = pv.plan_id
           WHERE m.user_id = $1`,
          [userId]
        );

        const { rows: recentOrders } = await db.query(
          `SELECT o.id, o.token_number, o.status, o.payment_status, o.total_poisha, o.created_at, r.name AS restaurant_name
           FROM orders o
           JOIN restaurants r ON r.id = o.restaurant_id
           WHERE o.customer_user_id = $1
           ORDER BY o.created_at DESC LIMIT 15`,
          [userId]
        );

        const { rows: tickets } = await db.query(
          `SELECT id, ticket_number, subject, status, priority, created_at
           FROM support_tickets WHERE user_id = $1 ORDER BY created_at DESC LIMIT 15`,
          [userId]
        );

        const { rows: supportGrants } = await db.query(
          `SELECT sg.id, sg.restaurant_id, r.name AS restaurant_name, sg.reason, sg.expires_at, sg.revoked_at, sg.created_at
           FROM support_access_grants sg
           JOIN restaurants r ON r.id = sg.restaurant_id
           WHERE sg.granted_to_user_id = $1 OR sg.restaurant_id IN (SELECT restaurant_id FROM restaurant_memberships WHERE user_id = $1)
           ORDER BY sg.created_at DESC LIMIT 10`,
          [userId]
        );

        return {
          user: uRows[0],
          restaurants,
          recentOrders,
          tickets,
          supportGrants,
        };
      }

      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(DISTINCT u.id)::text AS total
         FROM users u
         LEFT JOIN user_profiles up ON up.user_id = u.id
         LEFT JOIN restaurant_memberships m ON m.user_id = u.id
         LEFT JOIN restaurants r ON r.id = m.restaurant_id
         WHERE u.is_super_admin = FALSE
           AND ($1 = '' OR LOWER(COALESCE(u.email,'')) LIKE '%' || $1 || '%' OR LOWER(COALESCE(u.phone,'')) LIKE '%' || $1 || '%' OR LOWER(COALESCE(up.full_name,'')) LIKE '%' || $1 || '%' OR LOWER(COALESCE(r.name,'')) LIKE '%' || $1 || '%')
           AND ($2 = '' OR ($2 = 'active' AND u.is_active = TRUE AND (u.locked_until IS NULL OR u.locked_until <= NOW()))
                OR ($2 = 'disabled' AND u.is_active = FALSE)
                OR ($2 = 'locked' AND u.locked_until > NOW()))`,
        [search, status]
      );

      const { rows: customers } = await db.query(
        `SELECT u.id, u.email, u.phone, u.is_active, u.totp_enabled, u.email_verified_at,
                u.locked_until, u.last_login_at, u.created_at, up.full_name,
                COALESCE((SELECT string_agg(DISTINCT r.name || ' (' || m.role_code || ')', ', ')
                  FROM restaurant_memberships m JOIN restaurants r ON r.id = m.restaurant_id
                  WHERE m.user_id = u.id), '') AS linked_restaurants,
                (SELECT COUNT(*)::int FROM orders o WHERE o.customer_user_id = u.id) AS order_count,
                (SELECT COUNT(*)::int FROM support_tickets st WHERE st.user_id = u.id) AS ticket_count
         FROM users u
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE u.is_super_admin = FALSE
           AND ($1 = '' OR LOWER(COALESCE(u.email,'')) LIKE '%' || $1 || '%' OR LOWER(COALESCE(u.phone,'')) LIKE '%' || $1 || '%' OR LOWER(COALESCE(up.full_name,'')) LIKE '%' || $1 || '%'
                OR EXISTS (SELECT 1 FROM restaurant_memberships m2 JOIN restaurants r2 ON r2.id = m2.restaurant_id WHERE m2.user_id = u.id AND LOWER(r2.name) LIKE '%' || $1 || '%'))
           AND ($2 = '' OR ($2 = 'active' AND u.is_active = TRUE AND (u.locked_until IS NULL OR u.locked_until <= NOW()))
                OR ($2 = 'disabled' AND u.is_active = FALSE)
                OR ($2 = 'locked' AND u.locked_until > NOW()))
         ORDER BY u.created_at DESC
         LIMIT $3 OFFSET $4`,
        [search, status, limit, offset]
      );

      const total = Number(cnt?.total ?? 0);
      return {
        customers,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchCustomerSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.enum(['activate', 'deactivate', 'unlock']),
    userId: z.string().uuid(),
    reason: z.string().min(3).max(300),
  }),
  z.object({
    action: z.literal('grant_support_access'),
    restaurantId: z.string().uuid(),
    hours: z.number().int().min(1).max(24).default(4),
    reason: z.string().min(3).max(300),
  }),
  z.object({
    action: z.literal('revoke_support_access'),
    grantId: z.string().uuid(),
    reason: z.string().min(3).max(300).default('Revoked by Super Admin'),
  }),
]);

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = PatchCustomerSchema.parse(await req.json());

    await withPlatformContext(async (db) => {
      if (body.action === 'activate' || body.action === 'deactivate' || body.action === 'unlock') {
        const { rows } = await db.query<{ id: string; is_super_admin: boolean }>(
          `SELECT id, is_super_admin FROM users WHERE id = $1 LIMIT 1`,
          [body.userId]
        );
        if (rows.length === 0) throw new DomainError('User not found', 404, 'USER_NOT_FOUND');
        if (rows[0].is_super_admin) throw new DomainError('Cannot modify super admin account here', 403, 'FORBIDDEN');

        if (body.action === 'deactivate') {
          await db.query(`UPDATE users SET is_active = FALSE, updated_at = NOW() WHERE id = $1`, [body.userId]);
          await db.query(
            `UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
            [body.userId]
          );
        } else if (body.action === 'activate') {
          await db.query(
            `UPDATE users SET is_active = TRUE, failed_login_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE id = $1`,
            [body.userId]
          );
        } else {
          await db.query(
            `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE id = $1`,
            [body.userId]
          );
        }

        await writeAuditLog(db, {
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: `super_admin.user_${body.action}`,
          entityType: 'user',
          entityId: body.userId,
          reason: body.reason,
        });
      } else if (body.action === 'grant_support_access') {
        await db.query(
          `INSERT INTO support_access_grants (restaurant_id, granted_to_user_id, granted_by_user_id, reason, expires_at)
           VALUES ($1, $2, $2, $3, NOW() + make_interval(hours => $4::int))`,
          [body.restaurantId, ctx.userId, body.reason.trim(), body.hours]
        );
        await writeAuditLog(db, {
          restaurantId: body.restaurantId,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.support_access_granted',
          entityType: 'restaurant',
          entityId: body.restaurantId,
          reason: body.reason,
          afterData: { hours: body.hours },
        });
      } else if (body.action === 'revoke_support_access') {
        await db.query(`UPDATE support_access_grants SET revoked_at = NOW() WHERE id = $1`, [body.grantId]);
        await writeAuditLog(db, {
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.support_access_revoked',
          entityType: 'support_access_grant',
          entityId: body.grantId,
          reason: body.reason,
        });
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
