import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 50) || 50));
    const offset = (page - 1) * limit;

    // Registered customer views ONLY their own orders across restaurants
    const data = await withPlatformContext(async (db) => {
      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM orders WHERE customer_user_id = $1`,
        [ctx.userId]
      );
      const { rows: orders } = await db.query(
        `SELECT o.id, o.restaurant_id, r.name AS restaurant_name, r.slug AS restaurant_slug,
                o.token_number, o.status, o.payment_status, o.payment_method,
                o.total_poisha, o.created_at, o.estimated_ready_at
         FROM orders o
         JOIN restaurants r ON r.id = o.restaurant_id
         WHERE o.customer_user_id = $1
         ORDER BY o.created_at DESC
         LIMIT $2 OFFSET $3`,
        [ctx.userId, limit, offset]
      );
      const total = Number(cnt?.total ?? 0);
      return {
        orders,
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
