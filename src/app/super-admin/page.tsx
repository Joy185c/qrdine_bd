'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ShieldCheck, Building2, CheckCircle2, Ban, Plus, Loader2, LogOut,
  FileText, CreditCard, RefreshCw, AlertCircle, Store, Activity, Search, Eye, LifeBuoy, Settings, BarChart3, Mail,
} from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';
import { TenantDetailModal } from '@/components/super-admin/TenantDetailModal';
import { PlansCouponsPanel, SubscriptionsInvoicesPanel } from '@/components/super-admin/PlansSubscriptionsTab';
import { FinanceBillingPanel } from '@/components/super-admin/FinanceBillingTab';
import { SupportCustomersPanel } from '@/components/super-admin/SupportCustomersTab';
import { PlatformConfigPanel } from '@/components/super-admin/PlatformConfigTab';
import { SecurityCenterPanel } from '@/components/super-admin/SecurityCenterTab';
import { PlatformAnalyticsPanel } from '@/components/super-admin/PlatformAnalyticsTab';
import { EmailCenterTab } from '@/components/super-admin/EmailCenterTab';

interface TenantRow {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  email: string | null;
  phone: string | null;
  onboarding_status: string;
  operational_status: string;
  plan_code: string | null;
  plan_name: string | null;
  subscription_status: string | null;
  is_comp: boolean;
  owner_name?: string | null;
  owner_email?: string | null;
  branch_count?: number;
  staff_count?: number;
  order_count: number;
  table_count: number;
  created_at: string;
}

interface PlatformMetrics {
  totalTenants: number;
  approvedTenants: number;
  pendingTenants: number;
  suspendedTenants: number;
  totalOrders: number;
  activeOrders: number;
  openComplaints: number;
  mrrEstimatePoisha: number;
}

interface AuditLogRow {
  id: string;
  restaurant_name: string | null;
  actor_role: string;
  actor_email: string | null;
  action: string;
  entity_type: string;
  reason: string | null;
  created_at: string;
}

interface MonitoringData {
  health: {
    dbEngine: string;
    productionDbReady: boolean;
    migrationVersion: string;
    emailProvider: string;
    emailConfigured: boolean;
    paymentGatewayMode: string;
    paymentCredentialsConfigured: boolean;
    realtime: { totalSubscribers: number; restaurantChannels: number; orderChannels: number };
    uptimeSeconds: number;
  };
  alerts: {
    failedPayments24h: number;
    reconciliationNeeded: number;
    failedEmails24h: number;
    failedWebhooks24h: number;
    lockedAccounts: number;
    overdueOrders: number;
  };
  recentFailedEmails: Array<{
    id: string;
    recipient_email: string;
    template_code: string;
    provider: string;
    error_message: string | null;
    created_at: string;
  }>;
  recentFailedWebhooks: Array<{
    id: string;
    provider: string;
    external_event_id: string;
    signature_valid: boolean;
    processing_status: string;
    error_message: string | null;
    restaurant_name: string | null;
    created_at: string;
  }>;
  reconciliationPayments: Array<{
    id: string;
    token_number: string;
    restaurant_name: string;
    amount_poisha: string | number;
    reconciliation_note: string | null;
    updated_at: string;
  }>;
}

function fmt(poisha: number) {
  return '৳' + (poisha / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

export default function SuperAdminPage() {
  const router = useRouter();
  const [tab, setTab] = useState<'tenants' | 'plans' | 'subscriptions' | 'finance' | 'analytics' | 'support' | 'email' | 'config' | 'security' | 'audit' | 'monitoring'>('tenants');
  const [metrics, setMetrics] = useState<PlatformMetrics | null>(null);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [monitoring, setMonitoring] = useState<MonitoringData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);
  const [tenantSearch, setTenantSearch] = useState('');
  const [tenantStatusFilter, setTenantStatusFilter] = useState('');

  // Create restaurant form
  const [newName, setNewName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [planCode, setPlanCode] = useState<'starter' | 'growth' | 'pro'>('growth');
  const [creating, setCreating] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (tenantSearch.trim()) qs.set('search', tenantSearch.trim());
      if (tenantStatusFilter) qs.set('status', tenantStatusFilter);
      const ovRes = await fetch(`/api/super-admin/overview${qs.toString() ? `?${qs.toString()}` : ''}`);
      if (ovRes.status === 401 || ovRes.status === 403) {
        router.replace('/login');
        return;
      }
      const ov = await ovRes.json();
      setMetrics(ov.metrics);
      setTenants(ov.tenants || []);

      const [auRes, monRes] = await Promise.all([
        fetch('/api/super-admin/audit'),
        fetch('/api/super-admin/monitoring'),
      ]);
      if (auRes.ok) {
        const ad = await auRes.json();
        setAuditLogs(ad.logs || []);
      }
      if (monRes.ok) {
        const md = await monRes.json();
        setMonitoring(md);
      }
      setError('');
    } catch {
      setError('Failed to load platform console');
    } finally {
      setLoading(false);
    }
  }, [router, tenantSearch, tenantStatusFilter]);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadAll();
    }, 0);
    return () => clearTimeout(id);
  }, [loadAll]);

  async function tenantAction(
    restaurantId: string,
    action: 'approve' | 'reject' | 'suspend' | 'unsuspend' | 'assign_plan',
    extra?: { planCode?: string }
  ) {
    setActionMsg('');
    const reason = window.prompt(`Reason for ${action}:`, `${action} via Super Admin console`);
    if (!reason) return;
    const res = await fetch('/api/super-admin/restaurants', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restaurantId, action, reason, ...extra }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || 'Action failed');
    } else {
      setActionMsg(`Tenant ${action} succeeded.`);
      await loadAll();
    }
  }

  async function createTenant(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/api/super-admin/restaurants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName,
          ownerName,
          ownerEmail,
          ownerPhone,
          ownerPassword,
          planCode,
          approveImmediately: true,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || 'Failed to create restaurant');
        return;
      }
      setShowCreate(false);
      setNewName('');
      setOwnerName('');
      setOwnerEmail('');
      setOwnerPhone('');
      setOwnerPassword('');
      setActionMsg(`Created tenant ${d.restaurant.slug}`);
      await loadAll();
    } finally {
      setCreating(false);
    }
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

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-zinc-900">
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-900 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-zinc-900">QR Dine Super Admin</h1>
              <p className="text-xs text-zinc-500">Multi-tenant approvals, subscriptions & platform audit</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={loadAll}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 text-zinc-600 hover:bg-zinc-50"
              aria-label="Refresh"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-3.5 text-xs font-semibold text-white hover:bg-[#9A3412]"
            >
              <Plus className="h-4 w-4" />
              New Tenant
            </button>
            <button
              onClick={logout}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200 px-3 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}
        {actionMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {actionMsg}
          </div>
        )}

        {/* KPI Cards */}
        {metrics && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="text-xs font-medium text-zinc-500">Total Restaurants</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{metrics.totalTenants}</p>
              <p className="mt-1 text-xs text-zinc-500">
                {metrics.approvedTenants} approved · {metrics.pendingTenants} pending
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="text-xs font-medium text-zinc-500">Estimated MRR</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{fmt(metrics.mrrEstimatePoisha)}</p>
              <p className="mt-1 text-xs text-zinc-500">Active & trial billed plans</p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="text-xs font-medium text-zinc-500">Platform Orders</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{metrics.totalOrders}</p>
              <p className="mt-1 text-xs text-zinc-500">{metrics.activeOrders} active in kitchens</p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="text-xs font-medium text-zinc-500">Open Complaints</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{metrics.openComplaints}</p>
              <p className="mt-1 text-xs text-zinc-500">{metrics.suspendedTenants} suspended tenants</p>
            </div>
          </div>
        )}

        {/* Create Tenant Drawer */}
        {showCreate && (
          <form onSubmit={createTenant} className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-bold text-zinc-900">Create Restaurant Tenant</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <input
                required
                placeholder="Restaurant Name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="h-11 rounded-xl border border-zinc-300 px-3 text-sm"
              />
              <input
                required
                placeholder="Owner Full Name"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                className="h-11 rounded-xl border border-zinc-300 px-3 text-sm"
              />
              <input
                required
                type="email"
                placeholder="Owner Email"
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                className="h-11 rounded-xl border border-zinc-300 px-3 text-sm"
              />
              <input
                required
                placeholder="Owner Phone"
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                className="h-11 rounded-xl border border-zinc-300 px-3 text-sm"
              />
              <input
                required
                type="password"
                minLength={8}
                placeholder="Initial Password (8+ chars)"
                value={ownerPassword}
                onChange={(e) => setOwnerPassword(e.target.value)}
                className="h-11 rounded-xl border border-zinc-300 px-3 text-sm"
              />
              <select
                value={planCode}
                onChange={(e) => setPlanCode(e.target.value as 'starter' | 'growth' | 'pro')}
                className="h-11 rounded-xl border border-zinc-300 px-3 text-sm"
              >
                <option value="starter">Starter Plan</option>
                <option value="growth">Growth Plan</option>
                <option value="pro">Pro Plan</option>
              </select>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="min-h-[40px] rounded-xl border border-zinc-200 px-4 text-xs font-semibold text-zinc-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="min-h-[40px] rounded-xl bg-[#C2410C] px-4 text-xs font-semibold text-white hover:bg-[#9A3412]"
              >
                {creating ? 'Creating...' : 'Provision Tenant'}
              </button>
            </div>
          </form>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-2">
          {[
            { id: 'tenants', label: 'Restaurants & Approvals', icon: Building2 },
            { id: 'plans', label: 'Plans & Coupons', icon: CreditCard },
            { id: 'subscriptions', label: 'Subscriptions & Billing', icon: RefreshCw },
            { id: 'finance', label: 'Finance & Payments', icon: Store },
            { id: 'analytics', label: 'Platform Analytics', icon: BarChart3 },
            { id: 'support', label: 'Customers & Support', icon: LifeBuoy },
            { id: 'email', label: 'Email Center', icon: Mail },
            { id: 'config', label: 'Platform Config', icon: Settings },
            { id: 'security', label: 'Security & Audit Center', icon: ShieldCheck },
            { id: 'audit', label: 'Platform Audit Log', icon: FileText },
            { id: 'monitoring', label: 'System Monitoring', icon: Activity },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id as 'tenants' | 'plans' | 'subscriptions' | 'finance' | 'analytics' | 'support' | 'email' | 'config' | 'security' | 'audit' | 'monitoring')}
                className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition ${
                  tab === t.id ? 'bg-zinc-900 text-white' : 'bg-white text-zinc-600 hover:bg-zinc-100'
                }`}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Tenants Table */}
        {tab === 'tenants' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-200 bg-white p-3">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-400" />
                <input
                  value={tenantSearch}
                  onChange={(e) => setTenantSearch(e.target.value)}
                  placeholder="Search restaurant name, slug, or email..."
                  className="h-9 w-full rounded-xl border border-zinc-300 pl-9 pr-3 text-xs"
                />
              </div>
              <select
                value={tenantStatusFilter}
                onChange={(e) => setTenantStatusFilter(e.target.value)}
                className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
              >
                <option value="">All Statuses</option>
                <option value="pending_verification">Pending Verification</option>
                <option value="approved">Approved</option>
                <option value="suspended">Suspended</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>

          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-zinc-200 bg-zinc-50 text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-4 py-3">Restaurant</th>
                    <th className="px-4 py-3">Onboarding</th>
                    <th className="px-4 py-3">Plan</th>
                    <th className="px-4 py-3">Stats</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {tenants.map((t) => (
                    <tr key={t.id} className="hover:bg-zinc-50/70">
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-zinc-900">{t.name}</div>
                        <div className="text-xs text-zinc-500">
                          /{t.slug} · {t.city || 'BD'} · {t.owner_name || t.email}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1.5">
                          <StatusBadge tone={orderStatusTone(t.onboarding_status)}>
                            {t.onboarding_status.replace('_', ' ')}
                          </StatusBadge>
                          <StatusBadge tone={orderStatusTone(t.operational_status)}>
                            {t.operational_status}
                          </StatusBadge>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-zinc-800">{t.plan_name || 'None'}</div>
                        <div className="text-xs text-zinc-500">{t.subscription_status || 'inactive'}</div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-zinc-600">
                        {t.table_count} tables · {t.order_count} orders · {t.branch_count ?? 1} branches
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            onClick={() => setSelectedTenantId(t.id)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-zinc-300 bg-white px-2.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Manage
                          </button>
                          <Link
                            href={`/r/${t.slug}`}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-zinc-200 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                          >
                            <Store className="h-3.5 w-3.5" />
                            Menu
                          </Link>
                          {t.onboarding_status === 'pending_verification' && (
                            <button
                              onClick={() => tenantAction(t.id, 'approve')}
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-emerald-700 px-2.5 text-xs font-semibold text-white hover:bg-emerald-800"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve
                            </button>
                          )}
                          {t.onboarding_status === 'approved' && (
                            <button
                              onClick={() => tenantAction(t.id, 'suspend')}
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-200 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              Suspend
                            </button>
                          )}
                          {t.onboarding_status === 'suspended' && (
                            <button
                              onClick={() => tenantAction(t.id, 'unsuspend')}
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-zinc-900 px-2.5 text-xs font-semibold text-white"
                            >
                              Unsuspend
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          </div>
        )}

        {/* Plans & Coupons Tab */}
        {tab === 'plans' && <PlansCouponsPanel onUpdated={loadAll} />}

        {/* Subscriptions & Billing Tab */}
        {tab === 'subscriptions' && <SubscriptionsInvoicesPanel />}

        {/* Finance & Payments Tab */}
        {tab === 'finance' && (
          <FinanceBillingPanel
            restaurants={tenants.map((t) => ({ id: t.id, name: t.name, slug: t.slug }))}
          />
        )}

        {/* Customers & Support Tab */}
        {tab === 'support' && (
          <SupportCustomersPanel
            restaurants={tenants.map((t) => ({ id: t.id, name: t.name, slug: t.slug }))}
          />
        )}

        {/* Audit Log Tab */}
        {tab === 'audit' && (
          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-200 bg-zinc-50 font-semibold uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Tenant</th>
                    <th className="px-4 py-3">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-zinc-500">
                        {new Date(l.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-zinc-900">{l.action}</td>
                      <td className="px-4 py-3 text-zinc-700">
                        {l.actor_email || l.actor_role} ({l.actor_role})
                      </td>
                      <td className="px-4 py-3 text-zinc-600">{l.restaurant_name || 'Platform'}</td>
                      <td className="px-4 py-3 text-zinc-500">{l.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'email' && <EmailCenterTab />}
        {tab === 'config' && <PlatformConfigPanel />}
        {tab === 'security' && <SecurityCenterPanel />}
        {tab === 'analytics' && <PlatformAnalyticsPanel onSelectTenant={(id) => setSelectedTenantId(id)} />}

        {/* Monitoring Tab */}
        {tab === 'monitoring' && monitoring && (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <p className="text-xs font-medium text-zinc-500">Database & Migration</p>
                <p className="mt-1 font-mono text-base font-bold text-zinc-900">
                  {monitoring.health.dbEngine} ({monitoring.health.productionDbReady ? 'PostgreSQL' : 'Local PGlite'})
                </p>
                <p className="mt-1 truncate font-mono text-xs text-zinc-500">
                  {monitoring.health.migrationVersion}
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <p className="text-xs font-medium text-zinc-500">Email & Payment Providers</p>
                <p className="mt-1 font-mono text-base font-bold text-zinc-900">
                  Email: {monitoring.health.emailProvider}
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  SSLCommerz: {monitoring.health.paymentGatewayMode} (
                  {monitoring.health.paymentCredentialsConfigured ? 'keys set' : 'no keys'})
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <p className="text-xs font-medium text-zinc-500">Realtime SSE Bus</p>
                <p className="mt-1 font-mono text-base font-bold text-zinc-900">
                  {monitoring.health.realtime.totalSubscribers} subscribers
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  {monitoring.health.realtime.restaurantChannels} KDS · {monitoring.health.realtime.orderChannels} order streams
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <p className="text-xs font-medium text-zinc-500">24h Failure & Security Alerts</p>
                <p className="mt-1 font-mono text-base font-bold text-zinc-900">
                  {monitoring.alerts.failedPayments24h + monitoring.alerts.failedEmails24h + monitoring.alerts.failedWebhooks24h} alerts
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  {monitoring.alerts.reconciliationNeeded} recon · {monitoring.alerts.lockedAccounts} locked users · {monitoring.alerts.overdueOrders} overdue
                </p>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <h3 className="text-sm font-bold text-zinc-900">Recent Email Delivery Failures</h3>
                {monitoring.recentFailedEmails.length === 0 ? (
                  <p className="mt-3 text-xs text-zinc-500">No email delivery failures recorded.</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {monitoring.recentFailedEmails.map((em) => (
                      <div key={em.id} className="rounded-xl border border-rose-100 bg-rose-50/50 p-3 text-xs">
                        <div className="flex items-center justify-between font-semibold text-zinc-900">
                          <span>{em.recipient_email} ({em.template_code})</span>
                          <span className="font-mono text-rose-700">{em.provider}</span>
                        </div>
                        <p className="mt-1 text-zinc-600">{em.error_message || 'Delivery failed'}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <h3 className="text-sm font-bold text-zinc-900">Webhook & Payment Reconciliation Alerts</h3>
                {monitoring.recentFailedWebhooks.length === 0 && monitoring.reconciliationPayments.length === 0 ? (
                  <p className="mt-3 text-xs text-zinc-500">No webhook failures or payment mismatches.</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {monitoring.reconciliationPayments.map((rp) => (
                      <div key={rp.id} className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs">
                        <p className="font-semibold text-amber-900">
                          {rp.restaurant_name} · Order #{rp.token_number} ({fmt(Number(rp.amount_poisha))})
                        </p>
                        <p className="mt-1 text-amber-800">{rp.reconciliation_note || 'Needs manual reconciliation'}</p>
                      </div>
                    ))}
                    {monitoring.recentFailedWebhooks.map((wh) => (
                      <div key={wh.id} className="rounded-xl border border-rose-100 bg-rose-50/50 p-3 text-xs">
                        <p className="font-semibold text-zinc-900">
                          {wh.restaurant_name || 'Unknown'} · {wh.external_event_id}
                        </p>
                        <p className="mt-1 text-rose-700">{wh.error_message || wh.processing_status}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      <TenantDetailModal
        restaurantId={selectedTenantId}
        onClose={() => setSelectedTenantId(null)}
        onChanged={loadAll}
      />
    </div>
  );
}
