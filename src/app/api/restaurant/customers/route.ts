import { NextResponse } from 'next/server';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['orders.read']);
    const customers = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows } = await db.query(
        `SELECT c.id, c.display_name, c.phone, c.email, c.marketing_opt_in,
                c.dietary_preferences, c.spice_preference, c.total_orders,
                c.total_spent_poisha::text, c.last_order_at, c.last_booking_at,
                (u.id IS NOT NULL AND u.is_active = TRUE AND u.email_verified_at IS NOT NULL) AS is_verified_customer
         FROM customers c
         LEFT JOIN users u ON u.id = c.user_id
         WHERE c.restaurant_id = $1
         ORDER BY c.last_order_at DESC NULLS LAST, c.created_at DESC
         LIMIT 100`,
        [ctx.restaurantId]
      );
      return rows.map((r) => ({
        ...r,
        total_spent_poisha: Number((r as { total_spent_poisha?: string }).total_spent_poisha || 0),
      }));
    });
    return NextResponse.json({ customers });
  } catch (err) {
    return handleApiError(err);
  }
}
