import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { hashPassword, requireTenantAuth } from '@/lib/auth/session';
import { rawQuery, withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { assertStaffLimit } from '@/lib/entitlements';
import { writeAuditLog } from '@/lib/audit';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['staff.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: staff } = await db.query(
        `SELECT m.id AS membership_id, m.user_id, m.role_code, m.status, m.permission_overrides, m.created_at,
                u.email, u.phone, up.full_name
         FROM restaurant_memberships m
         JOIN users u ON u.id = m.user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE m.restaurant_id = $1
         ORDER BY m.created_at ASC`,
        [ctx.restaurantId]
      );
      const { rows: shifts } = await db.query(
        `SELECT ss.*, up.full_name
         FROM staff_shifts ss
         LEFT JOIN user_profiles up ON up.user_id = ss.user_id
         WHERE ss.restaurant_id = $1
         ORDER BY ss.shift_start DESC LIMIT 30`,
        [ctx.restaurantId]
      );
      const { rows: attendance } = await db.query(
        `SELECT sa.*, up.full_name
         FROM staff_attendance sa
         LEFT JOIN user_profiles up ON up.user_id = sa.user_id
         WHERE sa.restaurant_id = $1
         ORDER BY sa.clock_in_at DESC LIMIT 30`,
        [ctx.restaurantId]
      );
      return { staff, shifts, attendance };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const StaffPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('invite'),
    fullName: z.string().min(2).max(100),
    email: z.string().email(),
    phone: z.string().min(6).max(24),
    password: z.string().min(8).max(128),
    roleCode: z.enum(['manager', 'cashier', 'waiter', 'kitchen', 'inventory', 'accountant']),
  }),
  z.object({
    action: z.literal('create_shift'),
    userId: z.string().uuid(),
    roleCode: z.string(),
    shiftStart: z.string(),
    shiftEnd: z.string(),
  }),
  z.object({
    action: z.literal('clock_in'),
    userId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('clock_out'),
    attendanceId: z.string().uuid(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['staff.manage']);
    const body = StaffPostSchema.parse(await req.json());

    const res = await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'invite') {
        await assertStaffLimit(db, ctx.restaurantId);
        const email = body.email.trim().toLowerCase();
        const { rows: existingUser } = await rawQuery<{ id: string }>(
          `SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1`,
          [email]
        );
        let userId: string;
        if (existingUser.length > 0) {
          userId = existingUser[0].id;
        } else {
          const passHash = await hashPassword(body.password);
          const { rows: [nu] } = await rawQuery<{ id: string }>(
            `INSERT INTO users (email, phone, password_hash, is_active) VALUES ($1, $2, $3, TRUE) RETURNING id`,
            [email, body.phone.trim(), passHash]
          );
          await rawQuery(`INSERT INTO user_profiles (user_id, full_name) VALUES ($1, $2)`, [nu.id, body.fullName.trim()]);
          userId = nu.id;
        }

        const { rows: [mem] } = await db.query(
          `INSERT INTO restaurant_memberships (restaurant_id, user_id, role_code, status, invited_by)
           VALUES ($1, $2, $3, 'active', $4)
           ON CONFLICT (restaurant_id, user_id) DO UPDATE SET role_code = EXCLUDED.role_code, status = 'active'
           RETURNING *`,
          [ctx.restaurantId, userId, body.roleCode, ctx.userId]
        );

        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'staff.invited',
          entityType: 'restaurant_membership',
          entityId: userId,
          afterData: { email, roleCode: body.roleCode },
        });
        return mem;
      }

      if (body.action === 'create_shift') {
        const { rows: overlap } = await db.query(
          `SELECT id FROM staff_shifts
           WHERE restaurant_id = $1 AND user_id = $2 AND status != 'cancelled'
             AND shift_start < $4::timestamptz AND shift_end > $3::timestamptz`,
          [ctx.restaurantId, body.userId, body.shiftStart, body.shiftEnd]
        );
        if (overlap.length > 0) {
          throw new DomainError('Shift overlaps with an existing scheduled shift for this staff member', 409, 'SHIFT_OVERLAP');
        }
        const { rows: [sh] } = await db.query(
          `INSERT INTO staff_shifts (restaurant_id, user_id, role_code, shift_start, shift_end)
           VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz) RETURNING *`,
          [ctx.restaurantId, body.userId, body.roleCode, body.shiftStart, body.shiftEnd]
        );
        return sh;
      }

      if (body.action === 'clock_in') {
        const { rows: [att] } = await db.query(
          `INSERT INTO staff_attendance (restaurant_id, user_id) VALUES ($1, $2) RETURNING *`,
          [ctx.restaurantId, body.userId]
        );
        return att;
      }

      const { rows: [att] } = await db.query(
        `UPDATE staff_attendance SET clock_out_at = NOW() WHERE restaurant_id = $1 AND id = $2 RETURNING *`,
        [ctx.restaurantId, body.attendanceId]
      );
      return att;
    });

    return NextResponse.json({ ok: true, data: res }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const StaffPatchSchema = z.object({
  membershipId: z.string().uuid(),
  roleCode: z.enum(['manager', 'cashier', 'waiter', 'kitchen', 'inventory', 'accountant']).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  reason: z.string().min(3).max(240),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['staff.manage']);
    const body = StaffPatchSchema.parse(await req.json());

    await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: [mem] } = await db.query<{ user_id: string; role_code: string; status: string }>(
        `SELECT user_id, role_code, status FROM restaurant_memberships WHERE restaurant_id = $1 AND id = $2`,
        [ctx.restaurantId, body.membershipId]
      );
      if (!mem) throw new DomainError('Staff membership not found', 404, 'NOT_FOUND');
      if (mem.role_code === 'owner') {
        throw new DomainError('Cannot modify owner role or disable owner here', 403, 'PROTECTED_OWNER');
      }

      await db.query(
        `UPDATE restaurant_memberships SET
           role_code = COALESCE($1, role_code),
           status = COALESCE($2, status),
           updated_at = NOW()
         WHERE restaurant_id = $3 AND id = $4`,
        [body.roleCode ?? null, body.status ?? null, ctx.restaurantId, body.membershipId]
      );

      // Immediately revoke active sessions if disabled
      if (body.status === 'disabled') {
        await rawQuery(
          `UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND active_restaurant_id = $2`,
          [mem.user_id, ctx.restaurantId]
        );
      }

      await writeAuditLog(db, {
        restaurantId: ctx.restaurantId,
        actorUserId: ctx.userId,
        actorRole: ctx.roleCode,
        action: 'staff.updated',
        entityType: 'restaurant_membership',
        entityId: body.membershipId,
        reason: body.reason,
        beforeData: { roleCode: mem.role_code, status: mem.status },
        afterData: { roleCode: body.roleCode ?? mem.role_code, status: body.status ?? mem.status },
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
