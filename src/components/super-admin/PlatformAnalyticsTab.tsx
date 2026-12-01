'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3, TrendingUp, DollarSign, ShoppingBag, Users, Trophy,
  HeartPulse, Download, RefreshCw, AlertTriangle, Info, ArrowUpRight,
} from 'lucide-react';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis,
  Tooltip, CartesianGrid, Legend,
} from 'recharts';
import { StatusBadge } from '@/components/ui/Badge';

type AnalyticsSubTab =
  | 'overview'
  | 'growth'
  | 'revenue'
  | 'orders'
  | 'customers'
  | 'performance'
  | 'health'
  | 'export';

function fmtBdt(poisha: number | string | null | undefined) {
  if (poisha === null || poisha === undefined) return '—';
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

function DeltaLabel({ pct, delta, isCurrency = false }: { pct: number | null; delta: number; isCurrency?: boolean }) {
  if (pct === null) {
    return <span className="text-[11px] text-zinc-400">Insufficient comparison data</span>;
  }
  const sign = delta >= 0 ? '+' : '';
  const valStr = isCurrency ? `${sign}${fmtBdt(delta)}` : `${sign}${delta}`;
  return (
    <span className={`text-[11px] font-medium ${delta >= 0 ? 'text-teal-700' : 'text-rose-700'}`}>
      {valStr} ({sign}{pct}%) vs prev
    </span>
  );
}

export function PlatformAnalyticsPanel({
  onSelectTenant,
}: {
  onSelectTenant?: (restaurantId: string) => void;
}) {
  const [subTab, setSubTab] = useState<AnalyticsSubTab>('overview');
  const [preset, setPreset] = useState('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [showDefs, setShowDefs] = useState(false);

  const [overview, setOverview] = useState<Record<string, unknown> | null>(null);
  const [growth, setGrowth] = useState<Record<string, unknown> | null>(null);
  const [revenue, setRevenue] = useState<Record<string, unknown> | null>(null);
  const [orders, setOrders] = useState<Record<string, unknown> | null>(null);
  const [customers, setCustomers] = useState<Record<string, unknown> | null>(null);
  const [perf, setPerf] = useState<Record<string, unknown> | null>(null);
  const [opsHealth, setOpsHealth] = useState<Record<string, unknown> | null>(null);

  const [perfSearch, setPerfSearch] = useState('');
  const [perfSort, setPerfSort] = useState('gmv');
  const [perfPage, setPerfPage] = useState(1);

  const buildQs = useCallback(() => {
    const qs = new URLSearchParams({ preset });
    if (preset === 'custom' && customFrom && customTo) {
      qs.set('from', new Date(`${customFrom}T00:00:00+06:00`).toISOString());
      qs.set('to', new Date(`${customTo}T23:59:59+06:00`).toISOString());
    }
    return qs.toString();
  }, [preset, customFrom, customTo]);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const qs = buildQs();
      const [ovR, grR, rvR, orR, cuR, opR] = await Promise.all([
        fetch(`/api/super-admin/analytics/overview?${qs}`),
        fetch(`/api/super-admin/analytics/growth?${qs}`),
        fetch(`/api/super-admin/analytics/revenue?${qs}`),
        fetch(`/api/super-admin/analytics/orders?${qs}`),
        fetch(`/api/super-admin/analytics/customers?${qs}`),
        fetch('/api/super-admin/analytics/operations'),
      ]);
      if (!ovR.ok) throw new Error('Failed to load platform analytics');
      setOverview(await ovR.json());
      if (grR.ok) setGrowth(await grR.json());
      if (rvR.ok) setRevenue(await rvR.json());
      if (orR.ok) setOrders(await orR.json());
      if (cuR.ok) setCustomers(await cuR.json());
      if (opR.ok) setOpsHealth(await opR.json());
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Analytics load failed');
    } finally {
      setLoading(false);
    }
  }, [buildQs]);

  const loadPerf = useCallback(async () => {
    const qs = new URLSearchParams(buildQs());
    if (perfSearch.trim()) qs.set('search', perfSearch.trim());
    qs.set('sortBy', perfSort);
    qs.set('page', String(perfPage));
    qs.set('limit', '15');
    const res = await fetch(`/api/super-admin/analytics/restaurants?${qs.toString()}`);
    if (res.ok) setPerf(await res.json());
  }, [buildQs, perfSearch, perfSort, perfPage]);

  useEffect(() => {
    const id = setTimeout(() => void loadAnalytics(), 0);
    return () => clearTimeout(id);
  }, [loadAnalytics]);

  useEffect(() => {
    if (subTab !== 'performance') return;
    const id = setTimeout(() => void loadPerf(), 0);
    return () => clearTimeout(id);
  }, [subTab, loadPerf]);

  const subTabs: Array<{ id: AnalyticsSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Executive Overview', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'growth', label: 'Growth & Tenants', icon: <TrendingUp className="h-4 w-4" /> },
    { id: 'revenue', label: 'Revenue & Subscriptions', icon: <DollarSign className="h-4 w-4" /> },
    { id: 'orders', label: 'Orders & Operations', icon: <ShoppingBag className="h-4 w-4" /> },
    { id: 'customers', label: 'Customer & Engagement', icon: <Users className="h-4 w-4" /> },
    { id: 'performance', label: 'Restaurant Performance', icon: <Trophy className="h-4 w-4" /> },
    { id: 'health', label: 'Operational Health', icon: <HeartPulse className="h-4 w-4" /> },
    { id: 'export', label: 'Reports & Export', icon: <Download className="h-4 w-4" /> },
  ];

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const ov = overview as any;
  const gr = growth as any;
  const rv = revenue as any;
  const ord = orders as any;
  const cu = customers as any;
  const pf = perf as any;
  const op = opsHealth as any;
  /* eslint-enable @typescript-eslint/no-explicit-any */

  return (
    <div className="space-y-6">
      {/* Header & Global Date Filter */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Platform Analytics & Intelligence</h2>
          <p className="text-xs text-zinc-500">
            Currency: <strong>BDT (৳)</strong> · Timezone: <strong>Asia/Dhaka (+06:00)</strong>
            {ov?.range?.label ? ` · Range: ${ov.range.label}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
            className="min-h-[38px] rounded-xl border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700"
          >
            <option value="today">Today</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
            <option value="this_month">This month</option>
            <option value="prev_month">Previous month</option>
            <option value="this_year">This year</option>
            <option value="custom">Custom range</option>
          </select>

          {preset === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-xs" />
              <span className="text-xs text-zinc-400">to</span>
              <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-xs" />
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowDefs((v) => !v)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
          >
            <Info className="h-3.5 w-3.5" />
            Definitions
          </button>

          <button
            type="button"
            onClick={() => void loadAnalytics()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {showDefs && ov?.definitions && (
        <div className="rounded-2xl border border-zinc-200 bg-stone-50 p-4 text-xs text-zinc-700">
          <p className="mb-2 font-bold text-zinc-900">Metric Definitions</p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {Object.entries(ov.definitions as Record<string, string>).map(([k, v]) => (
              <p key={k}><strong className="font-mono">{k}:</strong> {v}</p>
            ))}
          </div>
        </div>
      )}

      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 rounded-2xl border border-zinc-200 bg-white p-2">
        {subTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              subTab === t.id ? 'bg-teal-700 text-white' : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {loading && !ov ? (
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">
          Loading platform analytics...
        </div>
      ) : (
        <>
          {/* 1. Executive Overview */}
          {subTab === 'overview' && ov && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Active / Total Restaurants</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">
                    {ov.kpis.activeRestaurants} / {ov.kpis.totalRestaurants}
                  </p>
                  <DeltaLabel pct={ov.kpis.newRestaurants.pct} delta={ov.kpis.newRestaurants.delta} />
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Platform Orders (Period)</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{ov.kpis.totalOrders.current}</p>
                  <DeltaLabel pct={ov.kpis.totalOrders.pct} delta={ov.kpis.totalOrders.delta} />
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Restaurant Customer GMV</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{fmtBdt(ov.kpis.gmvPoisha.current)}</p>
                  <DeltaLabel pct={ov.kpis.gmvPoisha.pct} delta={ov.kpis.gmvPoisha.delta} isCurrency />
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">QRDine MRR / ARR</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{fmtBdt(ov.kpis.mrrPoisha)}</p>
                  <p className="text-[11px] text-zinc-500">
                    ARR: {fmtBdt(ov.kpis.arrPoisha)} · Paid Inv: {fmtBdt(ov.kpis.subscriptionRevenuePoisha.current)}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-zinc-200 bg-white p-6">
                <h3 className="text-sm font-bold text-zinc-900">Daily Orders & Restaurant GMV vs Subscription Revenue (BDT)</h3>
                <p className="text-xs text-zinc-500">Restaurant Customer GMV is tracked separately from QRDine subscription invoice revenue.</p>
                {ov.dailyTrend.length === 0 ? (
                  <p className="py-12 text-center text-xs text-zinc-500">Insufficient data for this date range.</p>
                ) : (
                  <div className="mt-4 h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={ov.dailyTrend}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        <Line type="monotone" dataKey="gmvBdt" name="Restaurant GMV (BDT)" stroke="#0f766e" strokeWidth={2} />
                        <Line type="monotone" dataKey="subscriptionRevenueBdt" name="Subscription Revenue (BDT)" stroke="#b45309" strokeWidth={2} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. Growth & Tenants */}
          {subTab === 'growth' && gr && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">New / Active / Inactive Tenants</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">
                    {gr.summary.newRestaurants} / {gr.summary.activeRestaurants} / {gr.summary.inactiveRestaurants}
                  </p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Paid vs Trial Tenants</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">
                    {gr.summary.paidRestaurants} paid · {gr.summary.trialRestaurants} trial
                  </p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Total / Active Branches</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">
                    {gr.summary.activeBranches} / {gr.summary.totalBranches}
                  </p>
                  <p className="text-[11px] text-zinc-500">Avg {gr.summary.avgBranchesPerTenant} per tenant</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Cancelled / Churn Rate</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">
                    {gr.summary.cancelledSubscriptions} ({gr.summary.churnRatePct !== null ? `${gr.summary.churnRatePct}%` : 'Insufficient data'})
                  </p>
                </div>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-2xl border border-zinc-200 bg-white p-6">
                  <h3 className="text-sm font-bold text-zinc-900">Tenant & Branch Growth Over Time</h3>
                  {gr.growthTrend.length === 0 ? (
                    <p className="py-10 text-center text-xs text-zinc-500">No new registrations in this period.</p>
                  ) : (
                    <div className="mt-4 h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={gr.growthTrend}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" />
                          <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Legend />
                          <Bar dataKey="new_restaurants" name="New Restaurants" fill="#0f766e" />
                          <Bar dataKey="new_branches" name="New Branches" fill="#78716c" />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-zinc-200 bg-white p-6">
                  <h3 className="text-sm font-bold text-zinc-900">Tenants by Subscription Plan</h3>
                  <div className="mt-4 space-y-2.5">
                    {gr.byPlan.map((p: { plan_code: string; plan_name: string; count: number }) => (
                      <div key={p.plan_code} className="flex items-center justify-between rounded-xl border border-zinc-100 bg-stone-50 px-4 py-2.5 text-xs">
                        <span className="font-semibold text-zinc-800">{p.plan_name}</span>
                        <span className="font-mono font-bold text-zinc-900">{p.count} tenants</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3. Revenue & Subscriptions */}
          {subTab === 'revenue' && rv && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">MRR / ARR</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{fmtBdt(rv.kpis.mrrPoisha)}</p>
                  <p className="text-[11px] text-zinc-500">ARR: {fmtBdt(rv.kpis.arrPoisha)}</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Paid Subscription Invoices</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{fmtBdt(rv.kpis.subscriptionRevenuePoisha)}</p>
                  <p className="text-[11px] text-zinc-500">{rv.kpis.paidInvoicesCount} paid · {rv.kpis.pendingInvoicesCount} open</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Order Payment Refunds</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{fmtBdt(rv.kpis.refundsTotalPoisha)}</p>
                  <p className="text-[11px] text-zinc-500">{rv.kpis.failedOrderPaymentsCount} failed order payments</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Coupons & Expiring (7d)</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{rv.kpis.couponRedemptions} redemptions</p>
                  <p className="text-[11px] text-zinc-500">Discount: {fmtBdt(rv.kpis.couponDiscountPoisha)} · {rv.kpis.expiringNext7Days} expiring</p>
                </div>
              </div>

              <div className="rounded-2xl border border-zinc-200 bg-white p-6">
                <h3 className="text-sm font-bold text-zinc-900">Subscription Invoice Revenue by Plan (BDT)</h3>
                <div className="mt-4 h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={rv.planRevenue}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" />
                      <XAxis dataKey="plan_name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="paidInvoicesBdt" name="Paid Invoices (BDT)" fill="#0f766e" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {/* 4. Orders & Operations */}
          {subTab === 'orders' && ord && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Total / Completed Orders</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{ord.summary.totalOrders} / {ord.summary.completedOrders}</p>
                  <p className="text-[11px] text-zinc-500">{ord.summary.avgOrdersPerDay} avg/day</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Pending / Cancelled</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{ord.summary.pendingOrders} / {ord.summary.cancelledOrders}</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Restaurant Customer GMV</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{fmtBdt(ord.summary.gmvPoisha)}</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Average Order Value (AOV)</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{fmtBdt(ord.summary.aovPoisha)}</p>
                </div>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-2xl border border-zinc-200 bg-white p-6">
                  <h3 className="text-sm font-bold text-zinc-900">Peak Ordering Hours (Asia/Dhaka)</h3>
                  {ord.peakHours.length === 0 ? (
                    <p className="py-10 text-center text-xs text-zinc-500">No order timestamps in selected range.</p>
                  ) : (
                    <div className="mt-4 h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={ord.peakHours}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e4e4e7" />
                          <XAxis dataKey="hour" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Bar dataKey="count" name="Orders" fill="#0f766e" />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-zinc-200 bg-white p-6">
                  <h3 className="text-sm font-bold text-zinc-900">Order Status Distribution</h3>
                  <div className="mt-4 space-y-2">
                    {ord.byStatus.map((s: { status: string; count: number }) => (
                      <div key={s.status} className="flex items-center justify-between rounded-xl border border-zinc-100 bg-stone-50 px-4 py-2 text-xs">
                        <span className="font-mono font-semibold text-zinc-800">{s.status}</span>
                        <span className="font-mono font-bold text-zinc-900">{s.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 5. Customer & Engagement */}
          {subTab === 'customers' && cu && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Unique / Returning Customers</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{cu.summary.uniqueCustomers} / {cu.summary.returningCustomers}</p>
                  <p className="text-[11px] text-zinc-500">
                    Repeat rate: {cu.summary.repeatRatePct !== null ? `${cu.summary.repeatRatePct}%` : 'Insufficient data'}
                  </p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Customer Feedback</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{cu.summary.feedbackCount} entries</p>
                  <p className="text-[11px] text-zinc-500">Avg rating: {cu.summary.avgRating ?? 'N/A'}</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Complaints (Period)</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{cu.summary.complaintsCount}</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Support Tickets & Resolution</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{cu.summary.ticketsTotal} ({cu.summary.ticketsOpen} open)</p>
                  <p className="text-[11px] text-zinc-500">
                    Avg resolution: {cu.summary.avgTicketResolutionMins !== null ? `${cu.summary.avgTicketResolutionMins} mins` : 'Insufficient data'}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-zinc-200 bg-white p-6">
                <h3 className="text-sm font-bold text-zinc-900">Complaints by Category (Aggregated — No Customer PII)</h3>
                {cu.complaintsByCategory.length === 0 ? (
                  <p className="py-6 text-center text-xs text-zinc-500">No complaints recorded in this period.</p>
                ) : (
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    {cu.complaintsByCategory.map((c: { category: string; count: number }) => (
                      <div key={c.category} className="flex justify-between rounded-xl border border-zinc-100 bg-stone-50 px-4 py-2.5 text-xs">
                        <span className="font-mono text-zinc-700">{c.category}</span>
                        <span className="font-mono font-bold text-zinc-900">{c.count}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 6. Restaurant Performance */}
          {subTab === 'performance' && (
            <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-zinc-900">Restaurant Performance Breakdown</h3>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    placeholder="Search restaurant..."
                    value={perfSearch}
                    onChange={(e) => { setPerfSearch(e.target.value); setPerfPage(1); }}
                    className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs"
                  />
                  <select value={perfSort} onChange={(e) => { setPerfSort(e.target.value); setPerfPage(1); }} className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs">
                    <option value="gmv">Sort: Customer GMV</option>
                    <option value="orders">Sort: Order Volume</option>
                    <option value="branches">Sort: Branch Count</option>
                    <option value="complaints">Sort: Complaints</option>
                    <option value="newest">Sort: Newest</option>
                  </select>
                </div>
              </div>

              {pf && (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-zinc-200 text-zinc-500">
                          <th className="py-2 pr-3">Restaurant</th>
                          <th className="py-2 pr-3">Plan</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 pr-3">Branches</th>
                          <th className="py-2 pr-3">Orders</th>
                          <th className="py-2 pr-3">GMV</th>
                          <th className="py-2 pr-3">Pay Success</th>
                          <th className="py-2 text-right">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {pf.restaurants.map((r: {
                          id: string;
                          name: string;
                          plan_name: string | null;
                          onboarding_status: string;
                          branch_count: number;
                          orders_count: number;
                          gmvPoisha: number;
                          paymentSuccessRatePct: number | null;
                        }) => (
                          <tr key={r.id}>
                            <td className="py-2.5 pr-3 font-semibold text-zinc-900">{r.name}</td>
                            <td className="py-2.5 pr-3">{r.plan_name || 'None'}</td>
                            <td className="py-2.5 pr-3"><StatusBadge tone={r.onboarding_status === 'approved' ? 'success' : 'warning'}>{r.onboarding_status}</StatusBadge></td>
                            <td className="py-2.5 pr-3 font-mono">{r.branch_count}</td>
                            <td className="py-2.5 pr-3 font-mono">{r.orders_count}</td>
                            <td className="py-2.5 pr-3 font-mono">{fmtBdt(r.gmvPoisha)}</td>
                            <td className="py-2.5 pr-3 font-mono">{r.paymentSuccessRatePct !== null ? `${r.paymentSuccessRatePct}%` : 'N/A'}</td>
                            <td className="py-2.5 text-right">
                              {onSelectTenant && (
                                <button
                                  type="button"
                                  onClick={() => onSelectTenant(r.id)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-[11px] font-semibold text-teal-700 hover:bg-zinc-50"
                                >
                                  Inspect <ArrowUpRight className="h-3 w-3" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex items-center justify-between text-xs text-zinc-500">
                    <span>Page {pf.pagination.page} of {pf.pagination.totalPages}</span>
                    <div className="flex gap-2">
                      <button type="button" disabled={perfPage <= 1} onClick={() => setPerfPage((p) => p - 1)} className="rounded-lg border border-zinc-200 px-3 py-1 disabled:opacity-40">Prev</button>
                      <button type="button" disabled={perfPage >= pf.pagination.totalPages} onClick={() => setPerfPage((p) => p + 1)} className="rounded-lg border border-zinc-200 px-3 py-1 disabled:opacity-40">Next</button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* 7. Platform Operational Health */}
          {subTab === 'health' && op && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Active Tenants / 24h Orders</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{op.activeTenants} / {op.orders24h}</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">24h Payment Success</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">
                    {op.paymentSuccessRate24hPct !== null ? `${op.paymentSuccessRate24hPct}%` : 'Insufficient data'}
                  </p>
                  <p className="text-[11px] text-zinc-500">{op.failedPayments24h} failed in 24h</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Support & Sub Workload</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{op.supportBacklog} tickets</p>
                  <p className="text-[11px] text-zinc-500">{op.expiringSubscriptions7d} subs expiring in 7d</p>
                </div>
                <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                  <p className="text-xs font-medium text-zinc-500">Security & Infrastructure</p>
                  <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{op.openSecurityAlerts} open alerts</p>
                  <p className="text-[11px] text-zinc-500">{op.infrastructureStatus}</p>
                </div>
              </div>
            </div>
          )}

          {/* 8. Reports & Export */}
          {subTab === 'export' && (
            <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-zinc-900">CSV Analytics Exports</h3>
                <p className="text-xs text-zinc-500">
                  Exports respect your active date range ({ov?.range?.label ?? preset}), exclude customer PII, and guard against CSV formula injection.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  { id: 'overview', title: 'Executive Overview Trend', desc: 'Daily orders, Restaurant GMV, and Subscription Revenue.' },
                  { id: 'restaurants', title: 'Restaurant Performance', desc: 'Orders, GMV, plan, branch count, and payment success rate.' },
                  { id: 'revenue', title: 'Revenue & Subscriptions', desc: 'Plan-by-plan subscriber counts and paid invoice totals.' },
                  { id: 'orders', title: 'Order Status Breakdown', desc: 'Platform-wide order counts grouped by order status.' },
                  { id: 'growth', title: 'Platform Growth Trend', desc: 'Daily new restaurant and branch registrations.' },
                ].map((rep) => (
                  <div key={rep.id} className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-stone-50/50 p-4">
                    <div>
                      <p className="text-sm font-bold text-zinc-900">{rep.title}</p>
                      <p className="mt-1 text-xs text-zinc-600">{rep.desc}</p>
                    </div>
                    <a
                      href={`/api/super-admin/analytics/export?report=${rep.id}&${buildQs()}`}
                      className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download CSV
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
