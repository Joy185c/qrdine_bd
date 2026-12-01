import { NextResponse } from 'next/server';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';
import { fetchTenantEntitlements } from '@/lib/entitlements';
import { getBusinessDate } from '@/lib/utils';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['orders.read']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: [rest] } = await db.query<{
        id: string;
        slug: string;
        name: string;
        timezone: string;
        onboarding_status: string;
        operational_status: string;
        pause_reason: string | null;
        busy_extra_prep_minutes: number;
        busy_max_active_orders: number | null;
        manual_approval_mode: boolean;
      }>(
        `SELECT id, slug, name, timezone, onboarding_status, operational_status,
                pause_reason, busy_extra_prep_minutes, busy_max_active_orders, manual_approval_mode
         FROM restaurants WHERE id = $1`,
        [ctx.restaurantId]
      );

      const bDate = getBusinessDate(rest.timezone, 4);
      const entitlements = await fetchTenantEntitlements(db, ctx.restaurantId);

      const { rows: [kpi] } = await db.query<{
        today_orders: string;
        active_orders: string;
        today_gross_poisha: string;
        today_paid_poisha: string;
        pending_cash_count: string;
        open_requests: string;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM orders WHERE restaurant_id = $1 AND business_date = $2)::text AS today_orders,
           (SELECT COUNT(*) FROM orders WHERE restaurant_id = $1 AND status IN ('submitted','awaiting_verification','accepted','preparing','delayed','ready'))::text AS active_orders,
           (SELECT COALESCE(SUM(total_poisha), 0) FROM orders WHERE restaurant_id = $1 AND business_date = $2 AND status NOT IN ('cancelled','rejected'))::text AS today_gross_poisha,
           (SELECT COALESCE(SUM(amount_poisha), 0) FROM payment_ledger_entries WHERE restaurant_id = $1 AND business_date = $2)::text AS today_paid_poisha,
           (SELECT COUNT(*) FROM orders WHERE restaurant_id = $1 AND payment_method = 'cash' AND payment_status = 'pending' AND status NOT IN ('cancelled','rejected'))::text AS pending_cash_count,
           (SELECT COUNT(*) FROM service_requests WHERE restaurant_id = $1 AND status = 'open')::text AS open_requests`,
        [ctx.restaurantId, bDate]
      );

      const { rows: activeOrders } = await db.query(
        `SELECT o.id, o.token_number, o.order_source, o.status, o.payment_status, o.payment_method,
                o.total_poisha, o.estimated_ready_at, o.created_at,
                t.table_number, t.display_name AS table_name
         FROM orders o
         LEFT JOIN restaurant_tables t ON t.id = o.table_id
         WHERE o.restaurant_id = $1 AND o.status IN ('submitted','awaiting_verification','accepted','preparing','delayed','ready')
         ORDER BY o.priority DESC, o.created_at ASC
         LIMIT 20`,
        [ctx.restaurantId]
      );

      const { rows: qrList } = await db.query(
        `SELECT id, qr_type, opaque_code, label FROM qr_tokens WHERE restaurant_id = $1 AND is_active = TRUE ORDER BY created_at ASC LIMIT 8`,
        [ctx.restaurantId]
      );

      return {
        restaurant: rest,
        businessDate: bDate,
        entitlements,
        roleCode: ctx.roleCode,
        permissions: Array.from(ctx.permissions),
        kpi: {
          todayOrders: Number(kpi.today_orders),
          activeOrders: Number(kpi.active_orders),
          todayGrossPoisha: Number(kpi.today_gross_poisha),
          todayPaidPoisha: Number(kpi.today_paid_poisha),
          pendingCashCount: Number(kpi.pending_cash_count),
          openServiceRequests: Number(kpi.open_requests),
        },
        activeOrders,
        sampleQrs: qrList,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
