import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? 1) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 100) || 100));
    const offset = (page - 1) * limit;
    const statusFilter = (req.nextUrl.searchParams.get('status') ?? '').trim();
    const search = (req.nextUrl.searchParams.get('search') ?? '').trim().toLowerCase();

    const data = await withPlatformContext(async (db) => {
      const { rows: [stats] } = await db.query<{
        total_tenants: string;
        approved_tenants: string;
        pending_tenants: string;
        suspended_tenants: string;
        total_orders: string;
        active_orders: string;
        open_complaints: string;
      }>(`
        SELECT
          (SELECT COUNT(*) FROM restaurants)::text AS total_tenants,
          (SELECT COUNT(*) FROM restaurants WHERE onboarding_status = 'approved')::text AS approved_tenants,
          (SELECT COUNT(*) FROM restaurants WHERE onboarding_status = 'pending_verification')::text AS pending_tenants,
          (SELECT COUNT(*) FROM restaurants WHERE onboarding_status = 'suspended')::text AS suspended_tenants,
          (SELECT COUNT(*) FROM orders)::text AS total_orders,
          (SELECT COUNT(*) FROM orders WHERE status IN ('submitted','awaiting_verification','accepted','preparing','delayed'))::text AS active_orders,
          (SELECT COUNT(*) FROM complaints WHERE status IN ('new','reviewing','escalated'))::text AS open_complaints
      `);

      const { rows: [rev] } = await db.query<{ mrr_poisha: string }>(`
        SELECT COALESCE(SUM(
          CASE
            WHEN s.billing_cycle = 'yearly' THEN pv.yearly_price_poisha / 12
            ELSE pv.monthly_price_poisha
          END
        ), 0)::text AS mrr_poisha
        FROM subscriptions s
        JOIN plan_versions pv ON pv.id = s.plan_version_id
        WHERE s.status IN ('active', 'past_due', 'grace') AND s.is_comp = FALSE
      `);

      const { rows: [filteredCnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM restaurants r
         WHERE ($1 = '' OR r.onboarding_status = $1)
           AND ($2 = '' OR LOWER(r.name) LIKE '%' || $2 || '%' OR LOWER(r.slug) LIKE '%' || $2 || '%' OR LOWER(COALESCE(r.email,'')) LIKE '%' || $2 || '%')`,
        [statusFilter, search]
      );

      const { rows: tenants } = await db.query(
        `SELECT r.id, r.slug, r.name, r.city, r.email, r.phone, r.onboarding_status, r.operational_status,
                r.created_at, sp.code AS plan_code, sp.name AS plan_name, s.status AS subscription_status,
                s.is_comp, s.current_period_end,
                up.full_name AS owner_name, u.email AS owner_email,
                (SELECT COUNT(*)::int FROM orders o WHERE o.restaurant_id = r.id) AS order_count,
                (SELECT COUNT(*)::int FROM restaurant_tables t WHERE t.restaurant_id = r.id) AS table_count,
                (SELECT COUNT(*)::int FROM restaurant_branches b WHERE b.restaurant_id = r.id AND b.is_active = TRUE) AS branch_count,
                (SELECT COUNT(*)::int FROM restaurant_memberships m WHERE m.restaurant_id = r.id AND m.status != 'disabled') AS staff_count
         FROM restaurants r
         LEFT JOIN users u ON u.id = r.owner_user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         LEFT JOIN LATERAL (
           SELECT * FROM subscriptions sub WHERE sub.restaurant_id = r.id ORDER BY sub.created_at DESC LIMIT 1
         ) s ON TRUE
         LEFT JOIN plan_versions pv ON pv.id = s.plan_version_id
         LEFT JOIN subscription_plans sp ON sp.id = pv.plan_id
         WHERE ($1 = '' OR r.onboarding_status = $1)
           AND ($2 = '' OR LOWER(r.name) LIKE '%' || $2 || '%' OR LOWER(r.slug) LIKE '%' || $2 || '%' OR LOWER(COALESCE(r.email,'')) LIKE '%' || $2 || '%')
         ORDER BY
           CASE r.onboarding_status WHEN 'pending_verification' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
           r.created_at DESC
         LIMIT $3 OFFSET $4`,
        [statusFilter, search, limit, offset]
      );

      const totalTenants = Number(stats.total_tenants);
      const filteredTotal = Number(filteredCnt?.total ?? totalTenants);

      return {
        metrics: {
          totalTenants,
          approvedTenants: Number(stats.approved_tenants),
          pendingTenants: Number(stats.pending_tenants),
          suspendedTenants: Number(stats.suspended_tenants),
          totalOrders: Number(stats.total_orders),
          activeOrders: Number(stats.active_orders),
          openComplaints: Number(stats.open_complaints),
          mrrEstimatePoisha: Number(rev.mrr_poisha),
        },
        tenants,
        pagination: {
          page,
          limit,
          total: filteredTotal,
          totalPages: Math.max(1, Math.ceil(filteredTotal / limit)),
        },
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
