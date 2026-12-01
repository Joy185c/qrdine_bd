import { describe, it, expect, beforeAll } from 'vitest';
import { ensureBootstrapped } from '@/lib/db';
import {
  computePeriodDelta,
  escapeCsvCell,
  getAnalyticsOverview,
  getCustomerAnalytics,
  getGrowthAnalytics,
  getOperationalHealth,
  getOrdersAnalytics,
  getRestaurantPerformance,
  getRevenueAnalytics,
  resolveAnalyticsDateRange,
} from '@/lib/platform-analytics';

describe('Phase 9: Platform Analytics & Intelligence', () => {
  beforeAll(async () => {
    await ensureBootstrapped();
  });

  it('resolves Asia/Dhaka date presets and comparable previous periods accurately', () => {
    const fixedNow = new Date('2026-12-15T12:00:00.000Z');
    const today = resolveAnalyticsDateRange('today', null, null, fixedNow);
    expect(today.preset).toBe('today');
    expect(new Date(today.endIso).getTime()).toBeGreaterThan(new Date(today.startIso).getTime());

    const prevMonth = resolveAnalyticsDateRange('prev_month', null, null, fixedNow);
    expect(prevMonth.preset).toBe('prev_month');
    expect(new Date(prevMonth.prevEndIso).getTime()).toBeLessThan(new Date(prevMonth.startIso).getTime());

    const custom = resolveAnalyticsDateRange('custom', '2026-11-01', '2026-11-10', fixedNow);
    expect(custom.preset).toBe('custom');
    expect(custom.daysSpan).toBeGreaterThanOrEqual(9);
  });

  it('computes period deltas safely when previous value is zero and guards CSV formula injection', () => {
    const zeroPrev = computePeriodDelta(10, 0);
    expect(zeroPrev.delta).toBe(10);
    expect(zeroPrev.pct).toBeNull();

    const normal = computePeriodDelta(150, 100);
    expect(normal.delta).toBe(50);
    expect(normal.pct).toBe(50);

    expect(escapeCsvCell('=HYPERLINK("http://evil")')).toBe('"\'=HYPERLINK(""http://evil"")"');
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCsvCell('Dhaka Spice House')).toBe('Dhaka Spice House');
  });

  it('computes overview, growth, revenue, orders, customers, restaurant ranking, and ops health with integer poisha', async () => {
    const range = resolveAnalyticsDateRange('30d');

    const [ov, gr, rv, ord, cu, perf, ops] = await Promise.all([
      getAnalyticsOverview(range),
      getGrowthAnalytics(range),
      getRevenueAnalytics(range),
      getOrdersAnalytics(range),
      getCustomerAnalytics(range),
      getRestaurantPerformance(range, { sortBy: 'gmv', page: 1, limit: 10 }),
      getOperationalHealth(),
    ]);

    expect(ov.currency).toBe('BDT');
    expect(Number.isInteger(ov.kpis.mrrPoisha)).toBe(true);
    expect(ov.kpis.arrPoisha).toBe(ov.kpis.mrrPoisha * 12);
    expect(ov.kpis.totalRestaurants).toBeGreaterThanOrEqual(1);

    expect(gr.summary.totalRestaurants).toBe(ov.kpis.totalRestaurants);
    expect(gr.summary.totalBranches).toBeGreaterThanOrEqual(0);

    expect(rv.kpis.mrrPoisha).toBe(ov.kpis.mrrPoisha);
    expect(Number.isInteger(rv.kpis.subscriptionRevenuePoisha)).toBe(true);

    expect(ord.summary.totalOrders).toBe(ov.kpis.totalOrders.current);
    expect(Number.isInteger(ord.summary.gmvPoisha)).toBe(true);
    expect(Number.isInteger(ord.summary.aovPoisha)).toBe(true);

    expect(cu.summary.uniqueCustomers).toBeGreaterThanOrEqual(0);
    expect(perf.restaurants.length).toBeGreaterThanOrEqual(1);
    expect(ops.infrastructureStatus).toBe('Infrastructure monitoring not configured');
  });
});
