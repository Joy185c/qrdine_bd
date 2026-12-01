import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';
import { redactSecurityMetadata } from '@/lib/security-center';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const sp = req.nextUrl.searchParams;
    const search = sp.get('search')?.trim() || '';
    const entityType = sp.get('entityType')?.trim() || '';
    const actorId = sp.get('actorId')?.trim() || '';
    const restaurantId = sp.get('restaurantId')?.trim() || '';
    const from = sp.get('from')?.trim() || '';
    const to = sp.get('to')?.trim() || '';
    const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(sp.get('limit') ?? 25) || 25));
    const offset = (page - 1) * limit;

    const data = await withPlatformContext(async (db) => {
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (search) {
        params.push(`%${search}%`);
        conditions.push(`(a.action ILIKE $${params.length} OR a.entity_type ILIKE $${params.length} OR COALESCE(a.reason,'') ILIKE $${params.length} OR COALESCE(u.email,'') ILIKE $${params.length})`);
      }
      if (entityType) {
        params.push(entityType);
        conditions.push(`a.entity_type = $${params.length}`);
      }
      if (actorId) {
        params.push(actorId);
        conditions.push(`a.actor_user_id = $${params.length}`);
      }
      if (restaurantId) {
        params.push(restaurantId);
        conditions.push(`a.restaurant_id = $${params.length}`);
      }
      if (from) {
        params.push(from);
        conditions.push(`a.created_at >= $${params.length}::timestamptz`);
      }
      if (to) {
        params.push(to);
        conditions.push(`a.created_at <= $${params.length}::timestamptz`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         ${whereSql}`,
        params
      );

      const listParams = [...params, limit, offset];
      const { rows: logs } = await db.query<{
        id: string;
        restaurant_id: string | null;
        restaurant_name: string | null;
        actor_user_id: string | null;
        actor_email: string | null;
        actor_role: string;
        action: string;
        entity_type: string;
        entity_id: string | null;
        reason: string | null;
        before_data: unknown;
        after_data: unknown;
        request_id: string | null;
        ip_address: string | null;
        created_at: string;
      }>(
        `SELECT a.id, a.restaurant_id, r.name AS restaurant_name, a.actor_user_id,
                u.email AS actor_email, a.actor_role, a.action, a.entity_type,
                a.entity_id, a.reason, a.before_data, a.after_data, a.request_id,
                a.ip_address, a.created_at
         FROM audit_logs a
         LEFT JOIN restaurants r ON r.id = a.restaurant_id
         LEFT JOIN users u ON u.id = a.actor_user_id
         ${whereSql}
         ORDER BY a.created_at DESC
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      );

      const safeLogs = logs.map((l) => ({
        ...l,
        before_data: redactSecurityMetadata(l.before_data),
        after_data: redactSecurityMetadata(l.after_data),
      }));

      const { rows: entityTypes } = await db.query<{ entity_type: string }>(
        `SELECT DISTINCT entity_type FROM audit_logs ORDER BY entity_type ASC LIMIT 50`
      );

      const total = Number(cnt?.total ?? 0);
      return {
        logs: safeLogs,
        entityTypes: entityTypes.map((e) => e.entity_type),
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
