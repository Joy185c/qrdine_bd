import { z } from 'zod';
import { withPlatformContext } from '@/lib/db';
import { getIntegrationStatuses } from '@/lib/platform-config';

export const DatePresetSchema = z.enum([
  'today',
  '7d',
  '30d',
  '90d',
  'this_month',
  'prev_month',
  'this_year',
  'custom',
]);

export type DatePreset = z.infer<typeof DatePresetSchema>;

export interface ResolvedDateRange {
  preset: DatePreset;
  label: string;
  startIso: string;
  endIso: string;
  prevStartIso: string;
  prevEndIso: string;
  daysSpan: number;
}

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

function dhakaStartOfDayUtc(year: number, monthIndex: number, day: number): Date {
  return new Date(Date.UTC(year, monthIndex, day, 0, 0, 0, 0) - DHAKA_OFFSET_MS);
}

function getDhakaParts(now: Date): { year: number; month: number; day: number } {
  const shifted = new Date(now.getTime() + DHAKA_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
  };
}

export function resolveAnalyticsDateRange(
  presetRaw?: string | null,
  customFrom?: string | null,
  customTo?: string | null,
  now = new Date()
): ResolvedDateRange {
  const parsed = DatePresetSchema.safeParse(presetRaw ?? '30d');
  const preset: DatePreset = parsed.success ? parsed.data : '30d';
  const { year, month, day } = getDhakaParts(now);

  let start: Date;
  let end: Date = now;
  let label = 'Last 30 days';

  if (preset === 'today') {
    start = dhakaStartOfDayUtc(year, month, day);
    label = 'Today (Asia/Dhaka)';
  } else if (preset === '7d') {
    start = new Date(now.getTime() - 7 * 86_400_000);
    label = 'Last 7 days';
  } else if (preset === '90d') {
    start = new Date(now.getTime() - 90 * 86_400_000);
    label = 'Last 90 days';
  } else if (preset === 'this_month') {
    start = dhakaStartOfDayUtc(year, month, 1);
    label = 'This month';
  } else if (preset === 'prev_month') {
    const prevMonthYear = month === 0 ? year - 1 : year;
    const prevMonthIdx = month === 0 ? 11 : month - 1;
    start = dhakaStartOfDayUtc(prevMonthYear, prevMonthIdx, 1);
    end = new Date(dhakaStartOfDayUtc(year, month, 1).getTime() - 1);
    label = 'Previous month';
  } else if (preset === 'this_year') {
    start = dhakaStartOfDayUtc(year, 0, 1);
    label = 'This year';
  } else if (preset === 'custom' && customFrom && customTo) {
    const f = new Date(customFrom);
    const t = new Date(customTo);
    if (!Number.isNaN(f.getTime()) && !Number.isNaN(t.getTime()) && f <= t) {
      start = f;
      end = t;
      label = `${customFrom.slice(0, 10)} to ${customTo.slice(0, 10)}`;
    } else {
      start = new Date(now.getTime() - 30 * 86_400_000);
      label = 'Last 30 days';
    }
  } else {
    start = new Date(now.getTime() - 30 * 86_400_000);
    label = 'Last 30 days';
  }

  const spanMs = Math.max(60_000, end.getTime() - start.getTime());
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - spanMs);

  return {
    preset,
    label,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    prevStartIso: prevStart.toISOString(),
    prevEndIso: prevEnd.toISOString(),
    daysSpan: Math.max(1, Math.ceil(spanMs / 86_400_000)),
  };
}

export interface PeriodDelta {
  current: number;
  previous: number;
  delta: number;
  pct: number | null;
}

export function computePeriodDelta(current: number, previous: number): PeriodDelta {
  const delta = current - previous;
  const pct = previous > 0 ? Math.round((delta / previous) * 1000) / 10 : null;
  return { current, previous, delta, pct };
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const needsFormulaGuard = /^[=+\-@\t\r]/.test(raw);
  const safe = needsFormulaGuard ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export const METRIC_DEFINITIONS = {
  mrr: 'Sum of active/past_due/grace non-complimentary subscription plan prices (monthly_price_poisha, or yearly_price_poisha / 12).',
  arr: 'MRR multiplied by 12 (integer poisha).',
  subscriptionRevenue: 'Sum of total_poisha on paid platform invoices within the selected date range.',
  gmv: 'Sum of total_poisha on non-cancelled, non-rejected restaurant customer orders (NOT QRDine platform revenue).',
  activeTenants: 'Restaurants with onboarding_status = approved and operational_status != paused.',
  churn: 'Cancelled subscriptions divided by active + trial + cancelled subscriptions at period end.',
  repeatRate: 'Percentage of unique identifiable customers with 2+ non-cancelled orders.',
};

export async function getAnalyticsOverview(range: ResolvedDateRange) {
  return withPlatformContext(async (db) => {
    const { rows: [cur] } = await db.query<{
      total_restaurants: string;
      active_restaurants: string;
      new_restaurants: string;
      total_orders: string;
      gmv_poisha: string;
      sub_rev_poisha: string;
      unique_customers: string;
      open_tickets: string;
      open_alerts: string;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM restaurants)::text AS total_restaurants,
         (SELECT COUNT(*) FROM restaurants WHERE onboarding_status = 'approved' AND operational_status != 'paused')::text AS active_restaurants,
         (SELECT COUNT(*) FROM restaurants WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS new_restaurants,
         (SELECT COUNT(*) FROM orders WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS total_orders,
         (SELECT COALESCE(SUM(total_poisha), 0) FROM orders WHERE status NOT IN ('cancelled','rejected') AND created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS gmv_poisha,
         (SELECT COALESCE(SUM(total_poisha), 0) FROM invoices WHERE status = 'paid' AND created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS sub_rev_poisha,
         (SELECT COUNT(DISTINCT COALESCE(customer_user_id::text, guest_session_id::text)) FROM orders WHERE status NOT IN ('cancelled','rejected') AND created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS unique_customers,
         (SELECT COUNT(*) FROM support_tickets WHERE status IN ('open','pending','in_progress'))::text AS open_tickets,
         (SELECT COUNT(*) FROM security_alerts WHERE status IN ('new','acknowledged','investigating'))::text AS open_alerts`,
      [range.startIso, range.endIso]
    );

    const { rows: [prev] } = await db.query<{
      new_restaurants: string;
      total_orders: string;
      gmv_poisha: string;
      sub_rev_poisha: string;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM restaurants WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS new_restaurants,
         (SELECT COUNT(*) FROM orders WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS total_orders,
         (SELECT COALESCE(SUM(total_poisha), 0) FROM orders WHERE status NOT IN ('cancelled','rejected') AND created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS gmv_poisha,
         (SELECT COALESCE(SUM(total_poisha), 0) FROM invoices WHERE status = 'paid' AND created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS sub_rev_poisha`,
      [range.prevStartIso, range.prevEndIso]
    );

    const { rows: [mrrRow] } = await db.query<{ mrr_poisha: string }>(`
      SELECT COALESCE(SUM(
        CASE WHEN s.status IN ('active','past_due','grace') AND s.is_comp = FALSE
          THEN CASE WHEN s.billing_cycle = 'yearly' THEN pv.yearly_price_poisha / 12 ELSE pv.monthly_price_poisha END
          ELSE 0
        END
      ), 0)::text AS mrr_poisha
      FROM subscriptions s
      JOIN plan_versions pv ON pv.id = s.plan_version_id
    `);

    const { rows: dailyTrend } = await db.query<{
      date: string;
      orders_count: number;
      gmv_poisha: string;
      sub_rev_poisha: string;
    }>(
      `WITH ord AS (
         SELECT DATE(created_at AT TIME ZONE 'Asia/Dhaka')::text AS d,
                COUNT(*)::int AS cnt,
                COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN total_poisha ELSE 0 END), 0) AS gmv
         FROM orders
         WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz
         GROUP BY 1
       ),
       inv AS (
         SELECT DATE(created_at AT TIME ZONE 'Asia/Dhaka')::text AS d,
                COALESCE(SUM(CASE WHEN status = 'paid' THEN total_poisha ELSE 0 END), 0) AS sub_rev
         FROM invoices
         WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz
         GROUP BY 1
       )
       SELECT COALESCE(ord.d, inv.d) AS date,
              COALESCE(ord.cnt, 0)::int AS orders_count,
              COALESCE(ord.gmv, 0)::text AS gmv_poisha,
              COALESCE(inv.sub_rev, 0)::text AS sub_rev_poisha
       FROM ord
       FULL OUTER JOIN inv ON inv.d = ord.d
       ORDER BY date ASC`,
      [range.startIso, range.endIso]
    );

    const mrrPoisha = Number(mrrRow.mrr_poisha);
    return {
      currency: 'BDT',
      range,
      definitions: METRIC_DEFINITIONS,
      kpis: {
        totalRestaurants: Number(cur.total_restaurants),
        activeRestaurants: Number(cur.active_restaurants),
        newRestaurants: computePeriodDelta(Number(cur.new_restaurants), Number(prev.new_restaurants)),
        totalOrders: computePeriodDelta(Number(cur.total_orders), Number(prev.total_orders)),
        gmvPoisha: computePeriodDelta(Number(cur.gmv_poisha), Number(prev.gmv_poisha)),
        subscriptionRevenuePoisha: computePeriodDelta(Number(cur.sub_rev_poisha), Number(prev.sub_rev_poisha)),
        mrrPoisha,
        arrPoisha: mrrPoisha * 12,
        uniqueCustomers: Number(cur.unique_customers),
        openTickets: Number(cur.open_tickets),
        openAlerts: Number(cur.open_alerts),
      },
      dailyTrend: dailyTrend.map((d) => ({
        date: d.date,
        ordersCount: d.orders_count,
        gmvPoisha: Number(d.gmv_poisha),
        gmvBdt: Number(d.gmv_poisha) / 100,
        subscriptionRevenuePoisha: Number(d.sub_rev_poisha),
        subscriptionRevenueBdt: Number(d.sub_rev_poisha) / 100,
      })),
    };
  });
}

export async function getGrowthAnalytics(range: ResolvedDateRange) {
  return withPlatformContext(async (db) => {
    const { rows: [summary] } = await db.query<{
      total_restaurants: string;
      active_restaurants: string;
      inactive_restaurants: string;
      new_restaurants: string;
      trial_restaurants: string;
      paid_restaurants: string;
      total_branches: string;
      active_branches: string;
      branches_added_period: string;
      cancelled_subs: string;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM restaurants)::text AS total_restaurants,
         (SELECT COUNT(*) FROM restaurants WHERE onboarding_status = 'approved' AND operational_status != 'paused')::text AS active_restaurants,
         (SELECT COUNT(*) FROM restaurants WHERE onboarding_status != 'approved' OR operational_status = 'paused')::text AS inactive_restaurants,
         (SELECT COUNT(*) FROM restaurants WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS new_restaurants,
         (SELECT COUNT(DISTINCT restaurant_id) FROM subscriptions WHERE status = 'trial')::text AS trial_restaurants,
         (SELECT COUNT(DISTINCT restaurant_id) FROM subscriptions WHERE status = 'active' AND is_comp = FALSE)::text AS paid_restaurants,
         (SELECT COUNT(*) FROM restaurant_branches)::text AS total_branches,
         (SELECT COUNT(*) FROM restaurant_branches WHERE is_active = TRUE)::text AS active_branches,
         (SELECT COUNT(*) FROM restaurant_branches WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS branches_added_period,
         (SELECT COUNT(*) FROM subscriptions WHERE status = 'cancelled')::text AS cancelled_subs`,
      [range.startIso, range.endIso]
    );

    const { rows: byPlan } = await db.query<{ plan_code: string; plan_name: string; count: number }>(
      `SELECT sp.code AS plan_code, sp.name AS plan_name, COUNT(DISTINCT s.restaurant_id)::int AS count
       FROM subscription_plans sp
       LEFT JOIN plan_versions pv ON pv.plan_id = sp.id
       LEFT JOIN subscriptions s ON s.plan_version_id = pv.id
       GROUP BY sp.id, sp.code, sp.name, sp.sort_order
       ORDER BY sp.sort_order ASC`
    );

    const { rows: growthTrend } = await db.query<{ date: string; new_restaurants: number; new_branches: number }>(
      `WITH r AS (
         SELECT DATE(created_at AT TIME ZONE 'Asia/Dhaka')::text AS d, COUNT(*)::int AS cnt
         FROM restaurants WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz GROUP BY 1
       ),
       b AS (
         SELECT DATE(created_at AT TIME ZONE 'Asia/Dhaka')::text AS d, COUNT(*)::int AS cnt
         FROM restaurant_branches WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz GROUP BY 1
       )
       SELECT COALESCE(r.d, b.d) AS date, COALESCE(r.cnt, 0)::int AS new_restaurants, COALESCE(b.cnt, 0)::int AS new_branches
       FROM r FULL OUTER JOIN b ON b.d = r.d
       ORDER BY date ASC`,
      [range.startIso, range.endIso]
    );

    const totalRest = Number(summary.total_restaurants);
    const totalBranches = Number(summary.total_branches);
    const paid = Number(summary.paid_restaurants);
    const trial = Number(summary.trial_restaurants);
    const cancelled = Number(summary.cancelled_subs);
    const denom = paid + trial + cancelled;

    return {
      range,
      summary: {
        totalRestaurants: totalRest,
        activeRestaurants: Number(summary.active_restaurants),
        inactiveRestaurants: Number(summary.inactive_restaurants),
        newRestaurants: Number(summary.new_restaurants),
        trialRestaurants: trial,
        paidRestaurants: paid,
        totalBranches,
        activeBranches: Number(summary.active_branches),
        branchesAddedPeriod: Number(summary.branches_added_period),
        avgBranchesPerTenant: totalRest > 0 ? Math.round((totalBranches / totalRest) * 100) / 100 : 0,
        cancelledSubscriptions: cancelled,
        churnRatePct: denom > 0 ? Math.round((cancelled / denom) * 1000) / 10 : null,
      },
      byPlan,
      growthTrend,
    };
  });
}

export async function getRevenueAnalytics(range: ResolvedDateRange) {
  return withPlatformContext(async (db) => {
    const { rows: [inv] } = await db.query<{
      paid_poisha: string;
      paid_count: string;
      pending_poisha: string;
      pending_count: string;
      failed_poisha: string;
      failed_count: string;
    }>(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'paid' THEN total_poisha ELSE 0 END), 0)::text AS paid_poisha,
         COUNT(*) FILTER (WHERE status = 'paid')::text AS paid_count,
         COALESCE(SUM(CASE WHEN status = 'open' THEN total_poisha ELSE 0 END), 0)::text AS pending_poisha,
         COUNT(*) FILTER (WHERE status = 'open')::text AS pending_count,
         COALESCE(SUM(CASE WHEN status = 'failed' THEN total_poisha ELSE 0 END), 0)::text AS failed_poisha,
         COUNT(*) FILTER (WHERE status = 'failed')::text AS failed_count
       FROM invoices
       WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz`,
      [range.startIso, range.endIso]
    );

    const { rows: [ref] } = await db.query<{ refunded_poisha: string; failed_pay_count: string }>(
      `SELECT
         COALESCE(SUM(refunded_amount_poisha), 0)::text AS refunded_poisha,
         COUNT(*) FILTER (WHERE status = 'failed')::text AS failed_pay_count
       FROM payments
       WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz`,
      [range.startIso, range.endIso]
    );

    const { rows: [mrrRow] } = await db.query<{ mrr_poisha: string; expiring_7d: string }>(
      `SELECT
         COALESCE(SUM(
           CASE WHEN status IN ('active','past_due','grace') AND is_comp = FALSE
             THEN CASE WHEN billing_cycle = 'yearly' THEN pv.yearly_price_poisha / 12 ELSE pv.monthly_price_poisha END
             ELSE 0
           END
         ), 0)::text AS mrr_poisha,
         COUNT(*) FILTER (WHERE status IN ('trial','active') AND current_period_end BETWEEN NOW() AND NOW() + INTERVAL '7 days')::text AS expiring_7d
       FROM subscriptions s
       JOIN plan_versions pv ON pv.id = s.plan_version_id`
    );

    const { rows: [couponStats] } = await db.query<{ redemptions: string; discount_poisha: string }>(
      `SELECT
         COUNT(*)::text AS redemptions,
         COALESCE(SUM(discount_applied_poisha), 0)::text AS discount_poisha
       FROM coupon_redemptions
       WHERE redeemed_at BETWEEN $1::timestamptz AND $2::timestamptz`,
      [range.startIso, range.endIso]
    );

    const { rows: planRevenue } = await db.query<{
      plan_code: string;
      plan_name: string;
      paid_invoices_poisha: string;
      subscribers: number;
    }>(
      `SELECT sp.code AS plan_code, sp.name AS plan_name,
              COUNT(DISTINCT s.id)::int AS subscribers,
              COALESCE(SUM(CASE WHEN inv.status = 'paid' THEN inv.total_poisha ELSE 0 END), 0)::text AS paid_invoices_poisha
       FROM subscription_plans sp
       LEFT JOIN plan_versions pv ON pv.plan_id = sp.id
       LEFT JOIN subscriptions s ON s.plan_version_id = pv.id
       LEFT JOIN invoices inv ON inv.subscription_id = s.id AND inv.created_at BETWEEN $1::timestamptz AND $2::timestamptz
       GROUP BY sp.id, sp.code, sp.name, sp.sort_order
       ORDER BY sp.sort_order ASC`,
      [range.startIso, range.endIso]
    );

    const mrrPoisha = Number(mrrRow.mrr_poisha);
    return {
      currency: 'BDT',
      range,
      kpis: {
        mrrPoisha,
        arrPoisha: mrrPoisha * 12,
        subscriptionRevenuePoisha: Number(inv.paid_poisha),
        paidInvoicesCount: Number(inv.paid_count),
        pendingInvoicesPoisha: Number(inv.pending_poisha),
        pendingInvoicesCount: Number(inv.pending_count),
        failedInvoicesPoisha: Number(inv.failed_poisha),
        failedInvoicesCount: Number(inv.failed_count),
        refundsTotalPoisha: Number(ref.refunded_poisha),
        failedOrderPaymentsCount: Number(ref.failed_pay_count),
        expiringNext7Days: Number(mrrRow.expiring_7d),
        couponRedemptions: Number(couponStats.redemptions),
        couponDiscountPoisha: Number(couponStats.discount_poisha),
      },
      planRevenue: planRevenue.map((p) => ({
        ...p,
        paidInvoicesPoisha: Number(p.paid_invoices_poisha),
        paidInvoicesBdt: Number(p.paid_invoices_poisha) / 100,
      })),
    };
  });
}

export async function getOrdersAnalytics(range: ResolvedDateRange) {
  return withPlatformContext(async (db) => {
    const { rows: [stats] } = await db.query<{
      total_orders: string;
      completed_orders: string;
      pending_orders: string;
      cancelled_orders: string;
      gmv_poisha: string;
    }>(
      `SELECT
         COUNT(*)::text AS total_orders,
         COUNT(*) FILTER (WHERE status IN ('ready','collected','completed'))::text AS completed_orders,
         COUNT(*) FILTER (WHERE status IN ('submitted','awaiting_verification','accepted','preparing','delayed'))::text AS pending_orders,
         COUNT(*) FILTER (WHERE status IN ('cancelled','rejected'))::text AS cancelled_orders,
         COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN total_poisha ELSE 0 END), 0)::text AS gmv_poisha
       FROM orders
       WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz`,
      [range.startIso, range.endIso]
    );

    const { rows: byStatus } = await db.query<{ status: string; count: number }>(
      `SELECT status, COUNT(*)::int AS count
       FROM orders
       WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz
       GROUP BY status
       ORDER BY count DESC`,
      [range.startIso, range.endIso]
    );

    const { rows: peakHours } = await db.query<{ hour: number; count: number }>(
      `SELECT EXTRACT(HOUR FROM (created_at AT TIME ZONE 'Asia/Dhaka'))::int AS hour,
              COUNT(*)::int AS count
       FROM orders
       WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz
       GROUP BY 1
       ORDER BY hour ASC`,
      [range.startIso, range.endIso]
    );

    const { rows: branchBreakdown } = await db.query<{
      branch_name: string;
      restaurant_name: string;
      orders_count: number;
      gmv_poisha: string;
    }>(
      `SELECT rb.name AS branch_name, r.name AS restaurant_name,
              COUNT(o.id)::int AS orders_count,
              COALESCE(SUM(CASE WHEN o.status NOT IN ('cancelled','rejected') THEN o.total_poisha ELSE 0 END), 0)::text AS gmv_poisha
       FROM restaurant_branches rb
       JOIN restaurants r ON r.id = rb.restaurant_id
       LEFT JOIN orders o ON o.restaurant_id = r.id AND o.created_at BETWEEN $1::timestamptz AND $2::timestamptz
       WHERE rb.is_active = TRUE
       GROUP BY rb.id, rb.name, r.name
       ORDER BY orders_count DESC
       LIMIT 20`,
      [range.startIso, range.endIso]
    );

    const totalOrders = Number(stats.total_orders);
    const validOrders = totalOrders - Number(stats.cancelled_orders);
    const gmvPoisha = Number(stats.gmv_poisha);
    const aovPoisha = validOrders > 0 ? Math.round(gmvPoisha / validOrders) : 0;

    return {
      currency: 'BDT',
      range,
      summary: {
        totalOrders,
        completedOrders: Number(stats.completed_orders),
        pendingOrders: Number(stats.pending_orders),
        cancelledOrders: Number(stats.cancelled_orders),
        gmvPoisha,
        aovPoisha,
        avgOrdersPerDay: Math.round((totalOrders / range.daysSpan) * 10) / 10,
      },
      byStatus,
      peakHours,
      branchBreakdown: branchBreakdown.map((b) => ({
        ...b,
        gmvPoisha: Number(b.gmv_poisha),
      })),
    };
  });
}

export async function getCustomerAnalytics(range: ResolvedDateRange) {
  return withPlatformContext(async (db) => {
    const { rows: [cust] } = await db.query<{
      unique_customers: string;
      returning_customers: string;
      feedback_count: string;
      avg_rating: string | null;
      complaints_count: string;
      tickets_total: string;
      tickets_open: string;
      avg_resolution_mins: string | null;
    }>(
      `WITH cust_orders AS (
         SELECT COALESCE(customer_user_id::text, guest_session_id::text) AS cid,
                COUNT(*)::int AS cnt,
                MIN(created_at) AS first_order_at
         FROM orders
         WHERE status NOT IN ('cancelled','rejected')
           AND (customer_user_id IS NOT NULL OR guest_session_id IS NOT NULL)
           AND created_at BETWEEN $1::timestamptz AND $2::timestamptz
         GROUP BY 1
       )
       SELECT
         (SELECT COUNT(*) FROM cust_orders)::text AS unique_customers,
         (SELECT COUNT(*) FROM cust_orders WHERE cnt >= 2)::text AS returning_customers,
         (SELECT COUNT(*) FROM customer_feedback WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS feedback_count,
         (SELECT ROUND(AVG(food_rating)::numeric, 2)::text FROM customer_feedback WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz) AS avg_rating,
         (SELECT COUNT(*) FROM complaints WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS complaints_count,
         (SELECT COUNT(*) FROM support_tickets WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz)::text AS tickets_total,
         (SELECT COUNT(*) FROM support_tickets WHERE status IN ('open','pending','in_progress'))::text AS tickets_open,
         (SELECT ROUND(AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 60)::numeric, 1)::text
          FROM support_tickets WHERE resolved_at IS NOT NULL AND created_at BETWEEN $1::timestamptz AND $2::timestamptz) AS avg_resolution_mins`,
      [range.startIso, range.endIso]
    );

    const { rows: complaintsByCategory } = await db.query<{ category: string; count: number }>(
      `SELECT category, COUNT(*)::int AS count
       FROM complaints
       WHERE created_at BETWEEN $1::timestamptz AND $2::timestamptz
       GROUP BY category
       ORDER BY count DESC`,
      [range.startIso, range.endIso]
    );

    const unique = Number(cust.unique_customers);
    const returning = Number(cust.returning_customers);

    return {
      range,
      summary: {
        uniqueCustomers: unique,
        returningCustomers: returning,
        newCustomers: Math.max(0, unique - returning),
        repeatRatePct: unique > 0 ? Math.round((returning / unique) * 1000) / 10 : null,
        feedbackCount: Number(cust.feedback_count),
        avgRating: cust.avg_rating ? Number(cust.avg_rating) : null,
        complaintsCount: Number(cust.complaints_count),
        ticketsTotal: Number(cust.tickets_total),
        ticketsOpen: Number(cust.tickets_open),
        avgTicketResolutionMins: cust.avg_resolution_mins ? Number(cust.avg_resolution_mins) : null,
      },
      complaintsByCategory,
    };
  });
}

export async function getRestaurantPerformance(
  range: ResolvedDateRange,
  opts: { search?: string; sortBy?: string; page?: number; limit?: number } = {}
) {
  const page = Math.max(1, opts.page ?? 1);
  const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
  const offset = (page - 1) * limit;
  const search = (opts.search ?? '').trim().toLowerCase();

  const sortMap: Record<string, string> = {
    gmv: 'gmv_poisha DESC, orders_count DESC',
    orders: 'orders_count DESC, gmv_poisha DESC',
    complaints: 'complaints_count DESC, orders_count DESC',
    branches: 'branch_count DESC, orders_count DESC',
    newest: 'r.created_at DESC',
  };
  const orderBy = sortMap[opts.sortBy ?? 'gmv'] ?? sortMap.gmv;

  return withPlatformContext(async (db) => {
    const { rows: [cnt] } = await db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM restaurants r
       WHERE ($1 = '' OR LOWER(r.name) LIKE '%' || $1 || '%' OR LOWER(r.slug) LIKE '%' || $1 || '%')`,
      [search]
    );

    const { rows } = await db.query<{
      id: string;
      name: string;
      slug: string;
      onboarding_status: string;
      operational_status: string;
      plan_name: string | null;
      branch_count: number;
      orders_count: number;
      gmv_poisha: string;
      complaints_count: number;
      paid_payments: number;
      failed_payments: number;
    }>(
      `SELECT r.id, r.name, r.slug, r.onboarding_status, r.operational_status,
              sp.name AS plan_name,
              (SELECT COUNT(*)::int FROM restaurant_branches rb WHERE rb.restaurant_id = r.id AND rb.is_active = TRUE) AS branch_count,
              (SELECT COUNT(*)::int FROM orders o WHERE o.restaurant_id = r.id AND o.created_at BETWEEN $1::timestamptz AND $2::timestamptz) AS orders_count,
              (SELECT COALESCE(SUM(o.total_poisha), 0)::text FROM orders o WHERE o.restaurant_id = r.id AND o.status NOT IN ('cancelled','rejected') AND o.created_at BETWEEN $1::timestamptz AND $2::timestamptz) AS gmv_poisha,
              (SELECT COUNT(*)::int FROM complaints c WHERE c.restaurant_id = r.id AND c.created_at BETWEEN $1::timestamptz AND $2::timestamptz) AS complaints_count,
              (SELECT COUNT(*)::int FROM payments p WHERE p.restaurant_id = r.id AND p.status IN ('paid','partially_refunded','refunded') AND p.created_at BETWEEN $1::timestamptz AND $2::timestamptz) AS paid_payments,
              (SELECT COUNT(*)::int FROM payments p WHERE p.restaurant_id = r.id AND p.status = 'failed' AND p.created_at BETWEEN $1::timestamptz AND $2::timestamptz) AS failed_payments
       FROM restaurants r
       LEFT JOIN LATERAL (
         SELECT s.plan_version_id FROM subscriptions s WHERE s.restaurant_id = r.id ORDER BY s.created_at DESC LIMIT 1
       ) sub ON TRUE
       LEFT JOIN plan_versions pv ON pv.id = sub.plan_version_id
       LEFT JOIN subscription_plans sp ON sp.id = pv.plan_id
       WHERE ($3 = '' OR LOWER(r.name) LIKE '%' || $3 || '%' OR LOWER(r.slug) LIKE '%' || $3 || '%')
       ORDER BY ${orderBy}
       LIMIT $4 OFFSET $5`,
      [range.startIso, range.endIso, search, limit, offset]
    );

    const total = Number(cnt?.total ?? 0);
    return {
      currency: 'BDT',
      range,
      restaurants: rows.map((r) => {
        const payTotal = r.paid_payments + r.failed_payments;
        return {
          ...r,
          gmvPoisha: Number(r.gmv_poisha),
          paymentSuccessRatePct: payTotal > 0 ? Math.round((r.paid_payments / payTotal) * 1000) / 10 : null,
        };
      }),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  });
}

export async function getOperationalHealth() {
  const [dbData, integrations] = await Promise.all([
    withPlatformContext(async (db) => {
      const { rows: [m] } = await db.query<{
        active_tenants: string;
        orders_24h: string;
        paid_24h: string;
        failed_24h: string;
        open_tickets: string;
        expiring_subs_7d: string;
        open_security_alerts: string;
      }>(`
        SELECT
          (SELECT COUNT(*) FROM restaurants WHERE onboarding_status = 'approved' AND operational_status != 'paused')::text AS active_tenants,
          (SELECT COUNT(*) FROM orders WHERE created_at >= NOW() - INTERVAL '24 hours')::text AS orders_24h,
          (SELECT COUNT(*) FROM payments WHERE status IN ('paid','partially_refunded','refunded') AND created_at >= NOW() - INTERVAL '24 hours')::text AS paid_24h,
          (SELECT COUNT(*) FROM payments WHERE status = 'failed' AND created_at >= NOW() - INTERVAL '24 hours')::text AS failed_24h,
          (SELECT COUNT(*) FROM support_tickets WHERE status IN ('open','pending','in_progress'))::text AS open_tickets,
          (SELECT COUNT(*) FROM subscriptions WHERE status IN ('trial','active') AND current_period_end BETWEEN NOW() AND NOW() + INTERVAL '7 days')::text AS expiring_subs_7d,
          (SELECT COUNT(*) FROM security_alerts WHERE status IN ('new','acknowledged','investigating'))::text AS open_security_alerts
      `);
      return m;
    }),
    getIntegrationStatuses(),
  ]);

  const paid = Number(dbData.paid_24h);
  const failed = Number(dbData.failed_24h);

  return {
    activeTenants: Number(dbData.active_tenants),
    orders24h: Number(dbData.orders_24h),
    paymentSuccessRate24hPct: paid + failed > 0 ? Math.round((paid / (paid + failed)) * 1000) / 10 : null,
    failedPayments24h: failed,
    supportBacklog: Number(dbData.open_tickets),
    expiringSubscriptions7d: Number(dbData.expiring_subs_7d),
    openSecurityAlerts: Number(dbData.open_security_alerts),
    integrations: integrations.map((i) => ({
      code: i.code,
      name: i.name,
      configuration_status: i.configuration_status,
      last_check_status: i.last_check_status,
    })),
    infrastructureStatus: 'Infrastructure monitoring not configured',
  };
}
