import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? 1) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 50) || 50));
    const offset = (page - 1) * limit;

    const data = await withPlatformContext(async (db) => {
      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM audit_logs`
      );
      const { rows: logs } = await db.query(
        `SELECT a.id, a.restaurant_id, r.name AS restaurant_name, a.actor_role, a.action,
                a.entity_type, a.entity_id, a.reason, a.before_data, a.after_data, a.created_at,
                u.email AS actor_email
         FROM audit_logs a
         LEFT JOIN restaurants r ON r.id = a.restaurant_id
         LEFT JOIN users u ON u.id = a.actor_user_id
         ORDER BY a.created_at DESC
         LIMIT $1 OFFSET $2`,
        [limit, offset]
      );
      const total = Number(cnt?.total ?? 0);
      return {
        logs,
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
