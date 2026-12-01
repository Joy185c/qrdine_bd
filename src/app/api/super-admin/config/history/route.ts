import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

const CONFIG_ENTITY_TYPES = [
  'platform_settings',
  'platform_feature_flag',
  'platform_integration',
  'platform_maintenance',
];

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const sp = req.nextUrl.searchParams;
    const category = sp.get('category')?.trim() || '';
    const adminId = sp.get('adminId')?.trim() || '';
    const from = sp.get('from')?.trim() || '';
    const to = sp.get('to')?.trim() || '';
    const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(sp.get('limit') ?? 25) || 25));
    const offset = (page - 1) * limit;

    const data = await withPlatformContext(async (db) => {
      const conditions: string[] = [`a.entity_type = ANY($1::text[])`];
      const params: unknown[] = [CONFIG_ENTITY_TYPES];

      if (category && CONFIG_ENTITY_TYPES.includes(category)) {
        params.push(category);
        conditions.push(`a.entity_type = $${params.length}`);
      }
      if (adminId) {
        params.push(adminId);
        conditions.push(`a.actor_user_id = $${params.length}`);
      }
      if (from) {
        params.push(from);
        conditions.push(`a.created_at >= $${params.length}::timestamptz`);
      }
      if (to) {
        params.push(to);
        conditions.push(`a.created_at <= $${params.length}::timestamptz`);
      }

      const whereSql = `WHERE ${conditions.join(' AND ')}`;

      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM audit_logs a ${whereSql}`,
        params
      );

      const listParams = [...params, limit, offset];
      const { rows: history } = await db.query(
        `SELECT a.id, a.actor_user_id, u.email AS actor_email, a.actor_role,
                a.action, a.entity_type, a.entity_id, a.reason,
                a.before_data, a.after_data, a.ip_address, a.created_at
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         ${whereSql}
         ORDER BY a.created_at DESC
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      );

      const { rows: admins } = await db.query<{ id: string; email: string }>(
        `SELECT id, email FROM users WHERE is_super_admin = TRUE ORDER BY email ASC`
      );

      const total = Number(cnt?.total ?? 0);
      return {
        history,
        admins,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
