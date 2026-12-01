import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const sp = req.nextUrl.searchParams;
    const status = sp.get('status')?.trim() || '';
    const severity = sp.get('severity')?.trim() || '';
    const search = sp.get('search')?.trim() || '';
    const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(sp.get('limit') ?? 25) || 25));
    const offset = (page - 1) * limit;

    const data = await withPlatformContext(async (db) => {
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (status) {
        params.push(status);
        conditions.push(`sa.status = $${params.length}`);
      }
      if (severity) {
        params.push(severity);
        conditions.push(`sa.severity = $${params.length}`);
      }
      if (search) {
        params.push(`%${search}%`);
        conditions.push(`(sa.title ILIKE $${params.length} OR sa.alert_type ILIKE $${params.length} OR sa.evidence_summary ILIKE $${params.length})`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM security_alerts sa ${whereSql}`,
        params
      );

      const listParams = [...params, limit, offset];
      const { rows: alerts } = await db.query(
        `SELECT sa.*, r.name AS restaurant_name, au.email AS assigned_to_email
         FROM security_alerts sa
         LEFT JOIN restaurants r ON r.id = sa.restaurant_id
         LEFT JOIN users au ON au.id = sa.assigned_to_user_id
         ${whereSql}
         ORDER BY CASE sa.status WHEN 'new' THEN 1 WHEN 'investigating' THEN 2 WHEN 'acknowledged' THEN 3 ELSE 4 END,
                  CASE sa.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
                  sa.created_at DESC
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      );

      const total = Number(cnt?.total ?? 0);
      return {
        alerts,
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
