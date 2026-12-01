import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import {
  escapeCsvCell,
  getAnalyticsOverview,
  getGrowthAnalytics,
  getOrdersAnalytics,
  getRestaurantPerformance,
  getRevenueAnalytics,
  resolveAnalyticsDateRange,
} from '@/lib/platform-analytics';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const sp = req.nextUrl.searchParams;
    const report = sp.get('report') ?? 'restaurants';
    const range = resolveAnalyticsDateRange(sp.get('preset'), sp.get('from'), sp.get('to'));
    const generatedAt = new Date().toISOString();

    let rows: string[][] = [];

    if (report === 'restaurants') {
      const data = await getRestaurantPerformance(range, {
        search: sp.get('search') ?? '',
        sortBy: sp.get('sortBy') ?? 'gmv',
        page: 1,
        limit: 100,
      });
      rows = [
        ['Report', 'Restaurant Performance', 'Range', range.label, 'GeneratedAt', generatedAt],
        ['Restaurant', 'Slug', 'Status', 'Plan', 'Branches', 'Orders', 'GMV (BDT)', 'Complaints', 'Payment Success (%)'],
        ...data.restaurants.map((r) => [
          r.name,
          r.slug,
          r.onboarding_status,
          r.plan_name ?? 'None',
          String(r.branch_count),
          String(r.orders_count),
          (r.gmvPoisha / 100).toFixed(2),
          String(r.complaints_count),
          r.paymentSuccessRatePct !== null ? String(r.paymentSuccessRatePct) : 'N/A',
        ]),
      ];
    } else if (report === 'revenue') {
      const data = await getRevenueAnalytics(range);
      rows = [
        ['Report', 'Revenue & Subscriptions', 'Range', range.label, 'GeneratedAt', generatedAt],
        ['Plan Code', 'Plan Name', 'Subscribers', 'Paid Subscription Invoices (BDT)'],
        ...data.planRevenue.map((p) => [
          p.plan_code,
          p.plan_name,
          String(p.subscribers),
          p.paidInvoicesBdt.toFixed(2),
        ]),
      ];
    } else if (report === 'orders') {
      const data = await getOrdersAnalytics(range);
      rows = [
        ['Report', 'Order Status Distribution', 'Range', range.label, 'GeneratedAt', generatedAt],
        ['Status', 'Order Count'],
        ...data.byStatus.map((s) => [s.status, String(s.count)]),
      ];
    } else if (report === 'growth') {
      const data = await getGrowthAnalytics(range);
      rows = [
        ['Report', 'Platform Growth Trend', 'Range', range.label, 'GeneratedAt', generatedAt],
        ['Date (Asia/Dhaka)', 'New Restaurants', 'New Branches'],
        ...data.growthTrend.map((g) => [g.date, String(g.new_restaurants), String(g.new_branches)]),
      ];
    } else if (report === 'overview') {
      const data = await getAnalyticsOverview(range);
      rows = [
        ['Report', 'Executive Overview Trend', 'Range', range.label, 'GeneratedAt', generatedAt],
        ['Date (Asia/Dhaka)', 'Orders', 'Restaurant Customer GMV (BDT)', 'Platform Subscription Revenue (BDT)'],
        ...data.dailyTrend.map((d) => [
          d.date,
          String(d.ordersCount),
          d.gmvBdt.toFixed(2),
          d.subscriptionRevenueBdt.toFixed(2),
        ]),
      ];
    } else {
      throw new DomainError('Unsupported analytics export report type', 400, 'INVALID_REPORT_TYPE');
    }

    const csv = rows.map((line) => line.map(escapeCsvCell).join(',')).join('\n');
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="qrdine-analytics-${report}-${range.preset}.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
