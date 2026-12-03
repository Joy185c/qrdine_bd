'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Store, ChefHat, QrCode, ShoppingBag, UtensilsCrossed, CreditCard,
  BarChart3, Tag, Users, RefreshCw, LogOut, Loader2, ExternalLink,
  CheckCircle2, Clock, PauseCircle, PlayCircle, Mail, Award,
} from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';
import { PosOrderPanel, MenuManagerPanel } from '@/components/admin/PosMenuTab';
import { TablesQrPanel, PaymentsClosingPanel } from '@/components/admin/TablesPaymentsTab';
import { AnalyticsPanel, MarketingInventoryPanel, StaffFeedbackPlanPanel } from '@/components/admin/OpsAnalyticsTab';
import { EmailServicesTab } from '@/components/admin/EmailServicesTab';
import { CrmLoyaltyTab } from '@/components/admin/CrmLoyaltyTab';

function fmt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

type AdminTab = 'overview' | 'pos' | 'menu' | 'tables' | 'payments' | 'analytics' | 'marketing' | 'crm' | 'email' | 'team';

interface OverviewData {
  restaurant: {
    id: string;
    slug: string;
    name: string;
    onboarding_status: string;
    operational_status: string;
  };
  businessDate: string;
  roleCode: string;
  kpi: {
    todayOrders: number;
    activeOrders: number;
    todayGrossPoisha: number;
    todayPaidPoisha: number;
    pendingCashCount: number;
    openServiceRequests: number;
  };
  activeOrders: Array<{
    id: string;
    token_number: string;
    order_source: string;
    status: string;
    payment_status: string;
    payment_method: string;
    total_poisha: number | string;
    table_number: string | null;
    created_at: string;
  }>;
  sampleQrs: Array<{ id: string; opaque_code: string; label: string }>;
}

const TABS: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Orders & Live', icon: Store },
  { id: 'pos', label: 'Staff POS', icon: ShoppingBag },
  { id: 'menu', label: 'Menu', icon: UtensilsCrossed },
  { id: 'tables', label: 'Tables & QR', icon: QrCode },
  { id: 'payments', label: 'Cash & Closing', icon: CreditCard },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'marketing', label: 'Coupons & Stock', icon: Tag },
  { id: 'crm', label: 'CRM & Loyalty', icon: Award },
  { id: 'email', label: 'Email & Campaigns', icon: Mail },
  { id: 'team', label: 'Team & Plan', icon: Users },
];

export default function RestaurantAdminPage() {
  const router = useRouter();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusBusy, setStatusBusy] = useState(false);
  const [announcements, setAnnouncements] = useState<Array<{ id: string; title: string; body: string; priority: string; acknowledged_at: string | null }>>([]);

  const loadOverview = useCallback(async () => {
    try {
      const [res, annRes] = await Promise.all([
        fetch('/api/restaurant/overview'),
        fetch('/api/restaurant/announcements'),
      ]);
      if (res.status === 401) {
        router.replace('/login');
        return;
      }
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || 'Could not load restaurant workspace');
        return;
      }
      setData(d);
      if (annRes.ok) {
        const ad = await annRes.json();
        setAnnouncements((ad.announcements || []).filter((a: { acknowledged_at: string | null }) => !a.acknowledged_at));
      }
      setError('');
    } catch {
      setError('Network error loading dashboard');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadOverview();
    }, 0);
    return () => clearTimeout(id);
  }, [loadOverview]);

  async function setOperationalStatus(operationalStatus: 'open' | 'busy' | 'paused') {
    setStatusBusy(true);
    try {
      await fetch('/api/restaurant/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'operational_status',
          operationalStatus,
          pauseReason: operationalStatus === 'paused' ? 'Paused temporarily by kitchen staff' : null,
        }),
      });
      await loadOverview();
    } finally {
      setStatusBusy(false);
    }
  }

  async function transitionOrder(orderId: string, nextStatus: string) {
    await fetch(`/api/restaurant/orders/${orderId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'transition', nextStatus }),
    });
    await loadOverview();
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5]">
        <Loader2 className="h-8 w-8 animate-spin text-[#C2410C]" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] px-4">
        <div className="max-w-sm rounded-2xl border border-zinc-200 bg-white p-6 text-center">
          <p className="text-sm font-semibold text-rose-700">{error || 'Access denied'}</p>
          <Link href="/login" className="mt-4 inline-block text-sm font-semibold text-[#C2410C]">
            Sign in with staff account
          </Link>
        </div>
      </div>
    );
  }

  const rest = data.restaurant;

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-zinc-900">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#C2410C] text-white">
              <Store className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold text-zinc-900">{rest.name}</h1>
                <StatusBadge tone={orderStatusTone(rest.operational_status)}>{rest.operational_status}</StatusBadge>
              </div>
              <p className="text-xs text-zinc-500">
                Role: <span className="font-semibold capitalize">{data.roleCode}</span> · Day {data.businessDate}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Operational Controls */}
            <div className="flex rounded-xl border border-zinc-200 bg-zinc-50 p-0.5">
              <button
                disabled={statusBusy}
                onClick={() => setOperationalStatus('open')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                  rest.operational_status === 'open' ? 'bg-emerald-700 text-white' : 'text-zinc-600'
                }`}
              >
                <PlayCircle className="h-3.5 w-3.5" />
                Open
              </button>
              <button
                disabled={statusBusy}
                onClick={() => setOperationalStatus('busy')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                  rest.operational_status === 'busy' ? 'bg-amber-600 text-white' : 'text-zinc-600'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                Busy
              </button>
              <button
                disabled={statusBusy}
                onClick={() => setOperationalStatus('paused')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                  rest.operational_status === 'paused' ? 'bg-rose-700 text-white' : 'text-zinc-600'
                }`}
              >
                <PauseCircle className="h-3.5 w-3.5" />
                Pause
              </button>
            </div>

            <Link
              href="/kds"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              <ChefHat className="h-3.5 w-3.5" />
              Open KDS
            </Link>
            <Link
              href={`/r/${rest.slug}`}
              target="_blank"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
            >
              Public Menu
              <ExternalLink className="h-3 w-3" />
            </Link>
            <button
              onClick={loadOverview}
              aria-label="Refresh"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 text-zinc-600 hover:bg-zinc-50"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              onClick={logout}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-zinc-200 px-3 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        {/* Sub-nav Tabs */}
        <div className="border-t border-zinc-100 bg-zinc-50/70">
          <div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 py-2 sm:px-6">
            {TABS.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition ${
                    tab === t.id
                      ? 'bg-[#C2410C] text-white'
                      : 'text-zinc-700 hover:bg-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {announcements.length > 0 && (
          <div className="mb-5 space-y-2">
            {announcements.slice(0, 2).map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs">
                <div>
                  <span className="font-bold text-amber-950">{a.title}:</span>{' '}
                  <span className="text-amber-900">{a.body}</span>
                </div>
                <button
                  onClick={async () => {
                    await fetch('/api/restaurant/announcements', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ announcementId: a.id }),
                    });
                    setAnnouncements((prev) => prev.filter((x) => x.id !== a.id));
                  }}
                  className="rounded-lg bg-zinc-900 px-3 py-1 font-semibold text-white"
                >
                  Acknowledge
                </button>
              </div>
            ))}
          </div>
        )}
        {tab === 'overview' && (
          <div className="space-y-6">
            {/* KPIs */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <p className="text-xs font-medium text-zinc-500">Active Kitchen Queue</p>
                <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{data.kpi.activeOrders}</p>
                <p className="mt-1 text-xs text-zinc-500">{data.kpi.todayOrders} orders today</p>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <p className="text-xs font-medium text-zinc-500">Today Gross Revenue</p>
                <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{fmt(data.kpi.todayGrossPoisha)}</p>
                <p className="mt-1 text-xs text-zinc-500">Ledger collected {fmt(data.kpi.todayPaidPoisha)}</p>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <p className="text-xs font-medium text-zinc-500">Pending Cash Verifications</p>
                <p className="mt-1 font-mono text-2xl font-bold text-amber-700">{data.kpi.pendingCashCount}</p>
                <button
                  onClick={() => setTab('payments')}
                  className="mt-1 text-xs font-semibold text-[#C2410C] hover:underline"
                >
                  Open Cashier Drawer →
                </button>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <p className="text-xs font-medium text-zinc-500">Open Guest Requests</p>
                <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{data.kpi.openServiceRequests}</p>
                <button
                  onClick={() => setTab('tables')}
                  className="mt-1 text-xs font-semibold text-[#C2410C] hover:underline"
                >
                  Manage Tables & QR →
                </button>
              </div>
            </div>

            {/* Active Orders Table */}
            <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
              <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
                <h2 className="text-sm font-bold text-zinc-900">Active Orders</h2>
                <button
                  onClick={() => setTab('pos')}
                  className="rounded-lg bg-[#C2410C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#9A3412]"
                >
                  + New POS Order
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-zinc-50 text-xs font-semibold uppercase text-zinc-500">
                    <tr>
                      <th className="px-4 py-2.5">Token</th>
                      <th className="px-4 py-2.5">Source / Table</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Payment</th>
                      <th className="px-4 py-2.5">Total</th>
                      <th className="px-4 py-2.5 text-right">Quick Step</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {data.activeOrders.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-xs text-zinc-400">
                          No active orders right now. Scan a table QR or create a POS ticket.
                        </td>
                      </tr>
                    ) : (
                      data.activeOrders.map((ord) => (
                        <tr key={ord.id}>
                          <td className="px-4 py-3 font-mono font-bold text-zinc-900">#{ord.token_number}</td>
                          <td className="px-4 py-3 text-xs text-zinc-600">
                            {ord.table_number ? `Table ${ord.table_number}` : ord.order_source.replace('_', ' ')}
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge tone={orderStatusTone(ord.status)}>{ord.status}</StatusBadge>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <span className="capitalize">{ord.payment_method}</span> ·{' '}
                            <StatusBadge tone={orderStatusTone(ord.payment_status)}>{ord.payment_status}</StatusBadge>
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold">{fmt(ord.total_poisha)}</td>
                          <td className="px-4 py-3 text-right">
                            {ord.status === 'submitted' && (
                              <button
                                onClick={() => transitionOrder(ord.id, 'accepted')}
                                className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Accept
                              </button>
                            )}
                            {ord.status === 'accepted' && (
                              <button
                                onClick={() => transitionOrder(ord.id, 'preparing')}
                                className="rounded-lg bg-[#C2410C] px-3 py-1.5 text-xs font-semibold text-white"
                              >
                                Prepare
                              </button>
                            )}
                            {ord.status === 'preparing' && (
                              <button
                                onClick={() => transitionOrder(ord.id, 'ready')}
                                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white"
                              >
                                Ready
                              </button>
                            )}
                            {ord.status === 'ready' && (
                              <button
                                onClick={() => transitionOrder(ord.id, 'collected')}
                                className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white"
                              >
                                Collected
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === 'pos' && <PosOrderPanel onCreated={loadOverview} />}
        {tab === 'menu' && <MenuManagerPanel />}
        {tab === 'tables' && <TablesQrPanel />}
        {tab === 'payments' && <PaymentsClosingPanel />}
        {tab === 'analytics' && <AnalyticsPanel />}
        {tab === 'marketing' && <MarketingInventoryPanel />}
        {tab === 'crm' && <CrmLoyaltyTab />}
        {tab === 'email' && <EmailServicesTab />}
        {tab === 'team' && <StaffFeedbackPlanPanel />}
      </main>
    </div>
  );
}
