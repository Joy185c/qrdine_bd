import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const sp = req.nextUrl.searchParams;
    const category = sp.get('category')?.trim() || '';
    const severity = sp.get('severity')?.trim() || '';
    const search = sp.get('search')?.trim() || '';
    const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(sp.get('limit') ?? 25) || 25));
    const offset = (page - 1) * limit;

    const data = await withPlatformContext(async (db) => {
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (category) {
        params.push(category);
        conditions.push(`se.category = $${params.length}`);
      }
      if (severity) {
        params.push(severity);
        conditions.push(`se.severity = $${params.length}`);
      }
      if (search) {
        params.push(`%${search}%`);
        conditions.push(`(se.event_type ILIKE $${params.length} OR se.summary ILIKE $${params.length} OR COALESCE(se.ip_address,'') ILIKE $${params.length})`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM security_events se ${whereSql}`,
        params
      );

      const listParams = [...params, limit, offset];
      const { rows: events } = await db.query(
        `SELECT se.id, se.category, se.event_type, se.severity, se.actor_user_id,
                u.email AS actor_email, se.restaurant_id, r.name AS restaurant_name,
                se.ip_address, se.source, se.summary, se.metadata, se.created_at
         FROM security_events se
         LEFT JOIN users u ON u.id = se.actor_user_id
         LEFT JOIN restaurants r ON r.id = se.restaurant_id
         ${whereSql}
         ORDER BY se.created_at DESC
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      );

      const total = Number(cnt?.total ?? 0);
      return {
        events,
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
