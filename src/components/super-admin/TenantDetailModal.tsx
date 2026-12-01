'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  Building2, UserCheck, CreditCard, GitBranch, Sliders,
  Loader2, CheckCircle2, Ban, Unlock, Plus, AlertCircle,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';

function fmt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

interface TenantDetailResponse {
  restaurant: {
    id: string;
    slug: string;
    name: string;
    legal_name: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
    city: string | null;
    timezone: string;
    onboarding_status: string;
    operational_status: string;
    suspended_menu_visible: boolean;
    created_at: string;
  };
  settings: {
    tax_rate_bps: number;
    service_charge_bps: number;
    allow_cash_payment: boolean;
    allow_online_payment: boolean;
    allow_pay_after_meal: boolean;
  } | null;
  owner: {
    id: string;
    email: string | null;
    phone: string | null;
    full_name: string | null;
    is_active: boolean;
    totp_enabled: boolean;
    email_verified_at: string | null;
    locked_until: string | null;
    last_login_at: string | null;
  } | null;
  staff: Array<{
    membership_id: string;
    role_code: string;
    status: string;
    email: string;
    phone: string | null;
    full_name: string | null;
  }>;
  branches: Array<{
    id: string;
    code: string;
    name: string;
    address: string | null;
    city: string | null;
    phone: string | null;
    is_main: boolean;
    is_active: boolean;
  }>;
  subscription: {
    id: string;
    plan_code: string;
    plan_name: string;
    billing_cycle: string;
    status: string;
    is_comp: boolean;
    comp_reason: string | null;
    current_period_end: string;
    grace_ends_at: string | null;
  } | null;
  entitlements: {
    planCode: string;
    planName: string;
    status: string;
    maxTables: number;
    maxBranches: number;
    maxStaff: number;
    maxMenuItems: number;
    monthlyOrderLimit: number;
  };
  usage: {
    tablesUsed: number;
    staffUsed: number;
    branchesUsed: number;
    itemsUsed: number;
    ordersThisMonth: number;
  };
  overviewStats: {
    totalOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    grossRevenuePoisha: number;
    paidRevenuePoisha: number;
    openComplaints: number;
  };
  invoices: Array<{
    id: string;
    invoice_number: string;
    total_poisha: number | string;
    status: string;
    created_at: string;
  }>;
  auditLogs: Array<{
    id: string;
    action: string;
    actor_role: string;
    actor_email: string | null;
    reason: string | null;
    created_at: string;
  }>;
}

function UsageBar({ label, used, max }: { label: string; used: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div>
      <div className="flex justify-between text-xs">
        <span className="font-medium text-zinc-700">{label}</span>
        <span className="font-mono text-zinc-600">
          {used} / {max} ({pct}%)
        </span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-zinc-100">
        <div
          className={`h-full rounded-full ${pct >= 90 ? 'bg-rose-600' : pct >= 70 ? 'bg-amber-500' : 'bg-[#C2410C]'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function TenantDetailModal({
  restaurantId,
  onClose,
  onChanged,
}: {
  restaurantId: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [subTab, setSubTab] = useState<'overview' | 'usage' | 'team' | 'settings'>('overview');
  const [data, setData] = useState<TenantDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Plan & Comp inputs
  const [assignPlanCode, setAssignPlanCode] = useState<'starter' | 'growth' | 'pro'>('growth');
  const [compDays, setCompDays] = useState('30');
  const [compReason, setCompReason] = useState('Pilot partner complimentary access');

  // New branch inputs
  const [branchCode, setBranchCode] = useState('');
  const [branchName, setBranchName] = useState('');
  const [branchCity, setBranchCity] = useState('Dhaka');

  // Settings form
  const [formName, setFormName] = useState('');
  const [formLegalName, setFormLegalName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formAddress, setFormAddress] = useState('');
  const [formCity, setFormCity] = useState('');
  const [formOpStatus, setFormOpStatus] = useState<'open' | 'busy' | 'paused' | 'closed'>('open');
  const [formSuspendedVisible, setFormSuspendedVisible] = useState(true);
  const [formTaxPct, setFormTaxPct] = useState('0');
  const [formServicePct, setFormServicePct] = useState('0');
  const [formAllowCash, setFormAllowCash] = useState(true);
  const [formAllowOnline, setFormAllowOnline] = useState(true);
  const [formAllowPayAfter, setFormAllowPayAfter] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    setErr('');
    try {
      const res = await fetch(`/api/super-admin/restaurants/${restaurantId}`);
      const d = await res.json();
      if (!res.ok) {
        setErr(d.error || 'Failed to load tenant details');
        return;
      }
      setData(d);
      const r = d.restaurant;
      setFormName(r.name || '');
      setFormLegalName(r.legal_name || '');
      setFormEmail(r.email || '');
      setFormPhone(r.phone || '');
      setFormAddress(r.address || '');
      setFormCity(r.city || '');
      setFormOpStatus(r.operational_status || 'open');
      setFormSuspendedVisible(Boolean(r.suspended_menu_visible));
      if (d.entitlements?.planCode && ['starter', 'growth', 'pro'].includes(d.entitlements.planCode)) {
        setAssignPlanCode(d.entitlements.planCode);
      }
      if (d.settings) {
        setFormTaxPct(String(Number(d.settings.tax_rate_bps || 0) / 100));
        setFormServicePct(String(Number(d.settings.service_charge_bps || 0) / 100));
        setFormAllowCash(Boolean(d.settings.allow_cash_payment));
        setFormAllowOnline(Boolean(d.settings.allow_online_payment));
        setFormAllowPayAfter(Boolean(d.settings.allow_pay_after_meal));
      }
    } catch {
      setErr('Network error loading tenant');
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    const id = setTimeout(() => {
      if (restaurantId) {
        setSubTab('overview');
        setMsg('');
        void loadDetail();
      } else {
        setData(null);
      }
    }, 0);
    return () => clearTimeout(id);
  }, [restaurantId, loadDetail]);

  async function runRestaurantAction(
    action: 'approve' | 'reject' | 'suspend' | 'unsuspend' | 'assign_plan' | 'comp_account',
    extra: Record<string, unknown> = {}
  ) {
    if (!restaurantId) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/super-admin/restaurants', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantId,
          action,
          reason: (extra.reason as string) || `${action} via Tenant Account Detail`,
          ...extra,
        }),
      });
      const d = await res.json();
      if (!res.ok) setErr(d.error || 'Action failed');
      else {
        setMsg(`Action "${action}" completed.`);
        await loadDetail();
        onChanged();
      }
    } finally {
      setBusy(false);
    }
  }

  async function runDetailPatch(payload: Record<string, unknown>, successText: string) {
    if (!restaurantId) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch(`/api/super-admin/restaurants/${restaurantId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json();
      if (!res.ok) setErr(d.error || 'Update failed');
      else {
        setMsg(successText);
        await loadDetail();
        onChanged();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(restaurantId)}
      onClose={onClose}
      title={data ? data.restaurant.name : 'Tenant Account Details'}
      subtitle={data ? `/${data.restaurant.slug} · ${data.restaurant.city || 'BD'}` : undefined}
      maxWidth="max-w-4xl"
    >
      {loading && !data ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />
        </div>
      ) : data ? (
        <div className="space-y-5">
          {err && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {err}
            </div>
          )}
          {msg && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {msg}
            </div>
          )}

          {/* Sub-navigation */}
          <div className="flex flex-wrap gap-1.5 border-b border-zinc-100 pb-3">
            {[
              { id: 'overview', label: 'Overview & Owner', icon: Building2 },
              { id: 'usage', label: 'Plan & Usage', icon: CreditCard },
              { id: 'team', label: `Staff (${data.staff.length}) & Branches (${data.branches.length})`, icon: GitBranch },
              { id: 'settings', label: 'Profile & Settings', icon: Sliders },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id as typeof subTab)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition ${
                    subTab === t.id ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {subTab === 'overview' && (
            <div className="space-y-5">
              {/* Status + Quick Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={orderStatusTone(data.restaurant.onboarding_status)}>
                    {data.restaurant.onboarding_status.replace('_', ' ')}
                  </StatusBadge>
                  <StatusBadge tone={orderStatusTone(data.restaurant.operational_status)}>
                    {data.restaurant.operational_status}
                  </StatusBadge>
                  {data.subscription && (
                    <StatusBadge tone={data.subscription.is_comp ? 'accent' : 'info'}>
                      {data.subscription.plan_name} · {data.subscription.status}
                    </StatusBadge>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {data.restaurant.onboarding_status === 'pending_verification' && (
                    <>
                      <button
                        disabled={busy}
                        onClick={() => runRestaurantAction('approve', { reason: 'Approved after verification' })}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => runRestaurantAction('reject', { reason: 'Rejected during onboarding review' })}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                      >
                        Reject
                      </button>
                    </>
                  )}
                  {data.restaurant.onboarding_status === 'approved' && (
                    <button
                      disabled={busy}
                      onClick={() => runRestaurantAction('suspend', { reason: 'Suspended by Super Admin' })}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Suspend
                    </button>
                  )}
                  {(data.restaurant.onboarding_status === 'suspended' ||
                    data.restaurant.onboarding_status === 'rejected') && (
                    <button
                      disabled={busy}
                      onClick={() => runRestaurantAction('unsuspend', { reason: 'Reactivated by Super Admin' })}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-zinc-900 px-3 text-xs font-semibold text-white"
                    >
                      Reactivate
                    </button>
                  )}
                </div>
              </div>

              {/* Owner + Data Stats */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-zinc-200 p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-500">
                      <UserCheck className="h-3.5 w-3.5" />
                      Owner Account
                    </div>
                    {data.owner && (
                      <button
                        disabled={busy}
                        onClick={() => runDetailPatch({ action: 'unlock_owner' }, 'Owner account unlocked & active.')}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50"
                      >
                        <Unlock className="h-3 w-3" />
                        Unlock / Reset Lock
                      </button>
                    )}
                  </div>
                  {data.owner ? (
                    <dl className="mt-3 space-y-1.5 text-xs">
                      <div className="flex justify-between">
                        <dt className="text-zinc-500">Name</dt>
                        <dd className="font-semibold text-zinc-900">{data.owner.full_name || '—'}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-zinc-500">Email</dt>
                        <dd className="font-mono text-zinc-800">{data.owner.email || '—'}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-zinc-500">Phone</dt>
                        <dd className="font-mono text-zinc-800">{data.owner.phone || '—'}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-zinc-500">Security</dt>
                        <dd className="text-zinc-800">
                          {data.owner.totp_enabled ? '2FA Enabled' : '2FA Off'} ·{' '}
                          {data.owner.email_verified_at ? 'Verified' : 'Unverified'}
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-zinc-500">Last Login</dt>
                        <dd className="text-zinc-600">
                          {data.owner.last_login_at ? new Date(data.owner.last_login_at).toLocaleString() : 'Never'}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="mt-3 text-xs text-zinc-500">No owner user linked.</p>
                  )}
                </div>

                <div className="rounded-xl border border-zinc-200 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">Restaurant Data Overview</p>
                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg bg-zinc-50 p-2.5">
                      <p className="text-zinc-500">Total Orders</p>
                      <p className="font-mono text-base font-bold text-zinc-900">{data.overviewStats.totalOrders}</p>
                    </div>
                    <div className="rounded-lg bg-zinc-50 p-2.5">
                      <p className="text-zinc-500">Completed</p>
                      <p className="font-mono text-base font-bold text-emerald-700">{data.overviewStats.completedOrders}</p>
                    </div>
                    <div className="rounded-lg bg-zinc-50 p-2.5">
                      <p className="text-zinc-500">Gross Revenue</p>
                      <p className="font-mono text-base font-bold text-zinc-900">
                        {fmt(data.overviewStats.grossRevenuePoisha)}
                      </p>
                    </div>
                    <div className="rounded-lg bg-zinc-50 p-2.5">
                      <p className="text-zinc-500">Open Complaints</p>
                      <p className="font-mono text-base font-bold text-rose-700">
                        {data.overviewStats.openComplaints}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Recent Tenant Audit Log */}
              <div className="rounded-xl border border-zinc-200 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">Recent Tenant Audit Activity</p>
                <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-xs">
                  {data.auditLogs.length === 0 ? (
                    <p className="text-zinc-400">No audit entries yet.</p>
                  ) : (
                    data.auditLogs.map((a) => (
                      <div key={a.id} className="flex items-center justify-between gap-2 border-b border-zinc-100 py-1.5">
                        <span className="font-mono font-semibold text-zinc-800">{a.action}</span>
                        <span className="truncate text-zinc-500">{a.reason || a.actor_email || a.actor_role}</span>
                        <span className="shrink-0 font-mono text-[11px] text-zinc-400">
                          {new Date(a.created_at).toLocaleDateString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {subTab === 'usage' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-zinc-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-zinc-900">
                      {data.entitlements.planName} ({data.entitlements.status})
                    </p>
                    {data.subscription && (
                      <p className="text-xs text-zinc-500">
                        Period ends {new Date(data.subscription.current_period_end).toLocaleDateString()}
                        {data.subscription.is_comp ? ` · Comp: ${data.subscription.comp_reason || 'Active'}` : ''}
                      </p>
                    )}
                  </div>
                </div>
                <UsageBar label="Tables" used={data.usage.tablesUsed} max={data.entitlements.maxTables} />
                <UsageBar label="Active Staff" used={data.usage.staffUsed} max={data.entitlements.maxStaff} />
                <UsageBar label="Active Branches" used={data.usage.branchesUsed} max={data.entitlements.maxBranches} />
                <UsageBar label="Menu Items" used={data.usage.itemsUsed} max={data.entitlements.maxMenuItems} />
                <UsageBar label="Monthly Orders" used={data.usage.ordersThisMonth} max={data.entitlements.monthlyOrderLimit} />
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-zinc-200 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">Assign Plan</p>
                  <div className="mt-3 flex gap-2">
                    <select
                      value={assignPlanCode}
                      onChange={(e) => setAssignPlanCode(e.target.value as 'starter' | 'growth' | 'pro')}
                      className="h-10 flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
                    >
                      <option value="starter">Starter</option>
                      <option value="growth">Growth</option>
                      <option value="pro">Pro Enterprise</option>
                    </select>
                    <button
                      disabled={busy}
                      onClick={() =>
                        runRestaurantAction('assign_plan', {
                          planCode: assignPlanCode,
                          reason: `Assigned ${assignPlanCode} plan by Super Admin`,
                        })
                      }
                      className="min-h-[40px] rounded-xl bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800"
                    >
                      Assign
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-200 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">Grant Complimentary Days</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <input
                      type="number"
                      min="1"
                      max="365"
                      value={compDays}
                      onChange={(e) => setCompDays(e.target.value)}
                      className="h-10 w-20 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
                    />
                    <input
                      value={compReason}
                      onChange={(e) => setCompReason(e.target.value)}
                      placeholder="Comp reason"
                      className="h-10 min-w-[140px] flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
                    />
                    <button
                      disabled={busy}
                      onClick={() =>
                        runRestaurantAction('comp_account', {
                          compDays: Math.max(1, Math.min(365, Number(compDays) || 30)),
                          reason: compReason.trim() || 'Complimentary grant',
                        })
                      }
                      className="min-h-[40px] rounded-xl bg-[#C2410C] px-4 text-xs font-semibold text-white hover:bg-[#9A3412]"
                    >
                      Grant Comp
                    </button>
                  </div>
                </div>
              </div>

              {data.invoices.length > 0 && (
                <div className="rounded-xl border border-zinc-200 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">Recent Invoices</p>
                  <div className="mt-2 space-y-1.5 text-xs">
                    {data.invoices.map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between border-b border-zinc-100 py-1.5">
                        <span className="font-mono font-semibold">{inv.invoice_number}</span>
                        <span className="font-mono">{fmt(inv.total_poisha)}</span>
                        <StatusBadge tone={orderStatusTone(inv.status)}>{inv.status}</StatusBadge>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {subTab === 'team' && (
            <div className="grid gap-5 md:grid-cols-2">
              {/* Branches */}
              <div className="space-y-3 rounded-xl border border-zinc-200 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  Branches ({data.usage.branchesUsed} / {data.entitlements.maxBranches} active)
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runDetailPatch(
                      { action: 'create_branch', code: branchCode, name: branchName, city: branchCity },
                      `Branch ${branchName} added.`
                    ).then(() => {
                      setBranchCode('');
                      setBranchName('');
                    });
                  }}
                  className="grid grid-cols-3 gap-2"
                >
                  <input
                    required
                    placeholder="Code (e.g. DHK2)"
                    value={branchCode}
                    onChange={(e) => setBranchCode(e.target.value)}
                    className="h-9 rounded-lg border border-zinc-300 px-2.5 font-mono text-xs"
                  />
                  <input
                    required
                    placeholder="Branch Name"
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    className="col-span-2 h-9 rounded-lg border border-zinc-300 px-2.5 text-xs"
                  />
                  <input
                    placeholder="City"
                    value={branchCity}
                    onChange={(e) => setBranchCity(e.target.value)}
                    className="col-span-2 h-9 rounded-lg border border-zinc-300 px-2.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-[#C2410C] text-xs font-semibold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </form>
                <div className="space-y-2">
                  {data.branches.map((b) => (
                    <div key={b.id} className="flex items-center justify-between rounded-lg border border-zinc-100 p-2.5 text-xs">
                      <div>
                        <p className="font-semibold text-zinc-900">
                          <span className="font-mono text-[#C2410C]">{b.code}</span> · {b.name}
                        </p>
                        <p className="text-zinc-500">
                          {b.city || '—'} {b.is_main ? '· Main Branch' : ''}
                        </p>
                      </div>
                      {!b.is_main && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            runDetailPatch(
                              { action: 'toggle_branch', branchId: b.id, isActive: !b.is_active },
                              `Branch ${b.code} ${b.is_active ? 'deactivated' : 'activated'}.`
                            )
                          }
                          className="rounded-lg border border-zinc-200 px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50"
                        >
                          {b.is_active ? 'Deactivate' : 'Activate'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Staff Overview */}
              <div className="space-y-3 rounded-xl border border-zinc-200 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  Staff Roster ({data.staff.length})
                </p>
                <div className="max-h-72 space-y-2 overflow-y-auto">
                  {data.staff.map((m) => (
                    <div key={m.membership_id} className="flex items-center justify-between rounded-lg border border-zinc-100 p-2.5 text-xs">
                      <div className="min-w-0 pr-2">
                        <p className="truncate font-semibold text-zinc-900">{m.full_name || m.email}</p>
                        <p className="truncate text-zinc-500">{m.email}</p>
                      </div>
                      <StatusBadge tone="accent">{m.role_code}</StatusBadge>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {subTab === 'settings' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runDetailPatch(
                  {
                    action: 'update_profile_settings',
                    name: formName,
                    legalName: formLegalName || null,
                    email: formEmail || null,
                    phone: formPhone || null,
                    address: formAddress || null,
                    city: formCity || null,
                    operationalStatus: formOpStatus,
                    suspendedMenuVisible: formSuspendedVisible,
                    taxRateBps: Math.round(Number(formTaxPct || 0) * 100),
                    serviceChargeBps: Math.round(Number(formServicePct || 0) * 100),
                    allowCashPayment: formAllowCash,
                    allowOnlinePayment: formAllowOnline,
                    allowPayAfterMeal: formAllowPayAfter,
                  },
                  'Tenant profile & settings updated.'
                );
              }}
              className="space-y-4 rounded-xl border border-zinc-200 p-4 text-xs"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-medium text-zinc-600">Restaurant Name</label>
                  <input
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-3"
                  />
                </div>
                <div>
                  <label className="font-medium text-zinc-600">Legal Entity Name</label>
                  <input
                    value={formLegalName}
                    onChange={(e) => setFormLegalName(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-3"
                  />
                </div>
                <div>
                  <label className="font-medium text-zinc-600">Contact Email</label>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-3"
                  />
                </div>
                <div>
                  <label className="font-medium text-zinc-600">Phone</label>
                  <input
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-3"
                  />
                </div>
                <div>
                  <label className="font-medium text-zinc-600">Address</label>
                  <input
                    value={formAddress}
                    onChange={(e) => setFormAddress(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-3"
                  />
                </div>
                <div>
                  <label className="font-medium text-zinc-600">City</label>
                  <input
                    value={formCity}
                    onChange={(e) => setFormCity(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-3"
                  />
                </div>
                <div>
                  <label className="font-medium text-zinc-600">Operational Status</label>
                  <select
                    value={formOpStatus}
                    onChange={(e) => setFormOpStatus(e.target.value as typeof formOpStatus)}
                    className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-3"
                  >
                    <option value="open">Open</option>
                    <option value="busy">Busy</option>
                    <option value="paused">Paused</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-medium text-zinc-600">VAT (%)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="50"
                      value={formTaxPct}
                      onChange={(e) => setFormTaxPct(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-3 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-medium text-zinc-600">Service (%)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="30"
                      value={formServicePct}
                      onChange={(e) => setFormServicePct(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-3 font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 border-t border-zinc-100 pt-3">
                <label className="inline-flex items-center gap-2 font-medium text-zinc-700">
                  <input type="checkbox" checked={formAllowCash} onChange={(e) => setFormAllowCash(e.target.checked)} />
                  Allow Cash
                </label>
                <label className="inline-flex items-center gap-2 font-medium text-zinc-700">
                  <input type="checkbox" checked={formAllowOnline} onChange={(e) => setFormAllowOnline(e.target.checked)} />
                  Allow Online
                </label>
                <label className="inline-flex items-center gap-2 font-medium text-zinc-700">
                  <input type="checkbox" checked={formAllowPayAfter} onChange={(e) => setFormAllowPayAfter(e.target.checked)} />
                  Allow Pay-After-Meal
                </label>
                <label className="inline-flex items-center gap-2 font-medium text-zinc-700">
                  <input
                    type="checkbox"
                    checked={formSuspendedVisible}
                    onChange={(e) => setFormSuspendedVisible(e.target.checked)}
                  />
                  Menu Visible When Suspended
                </label>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[38px] rounded-xl bg-[#C2410C] px-4 text-xs font-semibold text-white hover:bg-[#9A3412]"
                >
                  Save Tenant Settings
                </button>
              </div>
            </form>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
