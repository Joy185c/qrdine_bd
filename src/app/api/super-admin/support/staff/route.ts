import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const restaurantId = (req.nextUrl.searchParams.get('restaurantId') ?? '').trim();
    const roleCode = (req.nextUrl.searchParams.get('roleCode') ?? '').trim();
    const status = (req.nextUrl.searchParams.get('status') ?? '').trim();
    const search = (req.nextUrl.searchParams.get('search') ?? '').trim().toLowerCase();
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 50) || 50));
    const offset = (page - 1) * limit;

    const data = await withPlatformContext(async (db) => {
      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM restaurant_memberships m
         JOIN users u ON u.id = m.user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         JOIN restaurants r ON r.id = m.restaurant_id
         WHERE ($1 = '' OR m.restaurant_id::text = $1)
           AND ($2 = '' OR m.role_code = $2)
           AND ($3 = '' OR m.status = $3)
           AND ($4 = '' OR LOWER(COALESCE(u.email,'')) LIKE '%' || $4 || '%' OR LOWER(COALESCE(up.full_name,'')) LIKE '%' || $4 || '%' OR LOWER(r.name) LIKE '%' || $4 || '%')`,
        [restaurantId, roleCode, status, search]
      );

      const { rows: staff } = await db.query(
        `SELECT m.id AS membership_id, m.restaurant_id, m.user_id, m.role_code, m.status AS membership_status, m.created_at,
                r.name AS restaurant_name, r.slug AS restaurant_slug,
                u.email, u.phone, u.is_active, u.locked_until, u.last_login_at, up.full_name,
                (SELECT string_agg(b.code, ', ') FROM restaurant_branches b WHERE b.restaurant_id = r.id AND b.is_active = TRUE) AS branch_codes
         FROM restaurant_memberships m
         JOIN users u ON u.id = m.user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         JOIN restaurants r ON r.id = m.restaurant_id
         WHERE ($1 = '' OR m.restaurant_id::text = $1)
           AND ($2 = '' OR m.role_code = $2)
           AND ($3 = '' OR m.status = $3)
           AND ($4 = '' OR LOWER(COALESCE(u.email,'')) LIKE '%' || $4 || '%' OR LOWER(COALESCE(up.full_name,'')) LIKE '%' || $4 || '%' OR LOWER(r.name) LIKE '%' || $4 || '%')
         ORDER BY m.created_at DESC
         LIMIT $5 OFFSET $6`,
        [restaurantId, roleCode, status, search, limit, offset]
      );

      const total = Number(cnt?.total ?? 0);
      return {
        staff,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchStaffSchema = z.object({
  membershipId: z.string().uuid(),
  action: z.enum(['disable_member', 'enable_member', 'revoke_sessions']),
  reason: z.string().min(3).max(300),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = PatchStaffSchema.parse(await req.json());

    await withPlatformContext(async (db) => {
      const { rows } = await db.query<{ id: string; restaurant_id: string; user_id: string; role_code: string }>(
        `SELECT id, restaurant_id, user_id, role_code FROM restaurant_memberships WHERE id = $1 LIMIT 1`,
        [body.membershipId]
      );
      if (rows.length === 0) throw new DomainError('Staff membership not found', 404, 'NOT_FOUND');
      const m = rows[0];

      if (body.action === 'disable_member') {
        await db.query(`UPDATE restaurant_memberships SET status = 'disabled', updated_at = NOW() WHERE id = $1`, [m.id]);
        await db.query(
          `UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND active_restaurant_id = $2 AND revoked_at IS NULL`,
          [m.user_id, m.restaurant_id]
        );
      } else if (body.action === 'enable_member') {
        await db.query(`UPDATE restaurant_memberships SET status = 'active', updated_at = NOW() WHERE id = $1`, [m.id]);
      } else if (body.action === 'revoke_sessions') {
        await db.query(
          `UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
          [m.user_id]
        );
      }

      await writeAuditLog(db, {
        restaurantId: m.restaurant_id,
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: `super_admin.staff_${body.action}`,
        entityType: 'restaurant_membership',
        entityId: m.id,
        reason: body.reason,
        afterData: { userId: m.user_id, roleCode: m.role_code },
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
