'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  CreditCard, Plus, Edit3, Tag, RefreshCw, Play, CheckCircle2,
  Ban, Clock, Loader2, AlertCircle,
} from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';

function fmt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

interface PlanFull {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthly_price_poisha: number | string;
  yearly_price_poisha: number | string;
  trial_days: number;
  support_tier: string;
  status: 'active' | 'archived';
  max_tables: number;
  max_branches: number;
  max_staff: number;
  max_menu_items: number;
  monthly_order_limit: number;
  storage_mb: number;
  subscriber_count: number;
  features: Record<string, boolean>;
}

interface CouponRow {
  id: string;
  code: string;
  discount_type: 'percentage' | 'fixed_poisha' | 'trial_extension_days';
  discount_value: number;
  max_redemptions: number | null;
  redemption_count: number;
  is_active: boolean;
}

export function PlansCouponsPanel({ onUpdated }: { onUpdated?: () => void }) {
  const [plans, setPlans] = useState<PlanFull[]>([]);
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Edit plan state
  const [editingPlan, setEditingPlan] = useState<PlanFull | null>(null);
  const [editMonthlyBdt, setEditMonthlyBdt] = useState('');
  const [editYearlyBdt, setEditYearlyBdt] = useState('');
  const [editTables, setEditTables] = useState('');
  const [editBranches, setEditBranches] = useState('');
  const [editStaff, setEditStaff] = useState('');
  const [editItems, setEditItems] = useState('');
  const [editOrders, setEditOrders] = useState('');
  const [editStatus, setEditStatus] = useState<'active' | 'archived'>('active');

  // Create plan state
  const [showCreatePlan, setShowCreatePlan] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newMonthlyBdt, setNewMonthlyBdt] = useState('2499');
  const [newYearlyBdt, setNewYearlyBdt] = useState('24990');
  const [newBranches, setNewBranches] = useState('2');
  const [newTables, setNewTables] = useState('20');

  // Create coupon state
  const [cpCode, setCpCode] = useState('');
  const [cpType, setCpType] = useState<'percentage' | 'fixed_poisha' | 'trial_extension_days'>('percentage');
  const [cpValue, setCpValue] = useState('20');
  const [cpMaxRedemptions, setCpMaxRedemptions] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/super-admin/plans');
    if (res.ok) {
      const d = await res.json();
      setPlans(d.plans || []);
      setCoupons(d.coupons || []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  function startEdit(p: PlanFull) {
    setEditingPlan(p);
    setEditMonthlyBdt(String(Number(p.monthly_price_poisha) / 100));
    setEditYearlyBdt(String(Number(p.yearly_price_poisha) / 100));
    setEditTables(String(p.max_tables));
    setEditBranches(String(p.max_branches));
    setEditStaff(String(p.max_staff));
    setEditItems(String(p.max_menu_items));
    setEditOrders(String(p.monthly_order_limit));
    setEditStatus(p.status);
  }

  async function savePlanEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPlan) return;
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/plans', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planId: editingPlan.id,
        monthlyPricePoisha: Math.round(Number(editMonthlyBdt) * 100),
        yearlyPricePoisha: Math.round(Number(editYearlyBdt) * 100),
        maxTables: Number(editTables),
        maxBranches: Number(editBranches),
        maxStaff: Number(editStaff),
        maxMenuItems: Number(editItems),
        monthlyOrderLimit: Number(editOrders),
        status: editStatus,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Failed to update plan');
    else {
      setMsg(`Updated plan ${editingPlan.name}.`);
      setEditingPlan(null);
      await load();
      onUpdated?.();
    }
  }

  async function createNewPlan(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_plan',
        code: newCode,
        name: newName,
        monthlyPricePoisha: Math.round(Number(newMonthlyBdt) * 100),
        yearlyPricePoisha: Math.round(Number(newYearlyBdt) * 100),
        maxBranches: Number(newBranches) || 1,
        maxTables: Number(newTables) || 15,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Failed to create plan');
    else {
      setMsg(`Created plan ${newName}.`);
      setShowCreatePlan(false);
      setNewCode('');
      setNewName('');
      await load();
      onUpdated?.();
    }
  }

  async function createCoupon(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    const val = cpType === 'fixed_poisha' ? Math.round(Number(cpValue) * 100) : Number(cpValue);
    const res = await fetch('/api/super-admin/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_coupon',
        code: cpCode,
        discountType: cpType,
        discountValue: val,
        maxRedemptions: cpMaxRedemptions ? Number(cpMaxRedemptions) : undefined,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Failed to create coupon');
    else {
      setMsg(`Created platform coupon ${cpCode.toUpperCase()}.`);
      setCpCode('');
      await load();
    }
  }

  async function toggleCoupon(couponId: string, isActive: boolean) {
    await fetch('/api/super-admin/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_coupon', couponId, isActive }),
    });
    load();
  }

  if (loading) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;

  return (
    <div className="space-y-6">
      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {err}
        </div>
      )}
      {msg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{msg}</div>}

      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-zinc-900">SaaS Subscription Plans ({plans.length})</h2>
        <button
          onClick={() => setShowCreatePlan((v) => !v)}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-3.5 text-xs font-semibold text-white hover:bg-[#9A3412]"
        >
          <Plus className="h-3.5 w-3.5" />
          New Plan
        </button>
      </div>

      {showCreatePlan && (
        <form onSubmit={createNewPlan} className="grid gap-3 rounded-2xl border border-zinc-200 bg-white p-5 sm:grid-cols-3">
          <input
            required
            placeholder="Plan code (e.g. enterprise)"
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            className="h-10 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
          />
          <input
            required
            placeholder="Plan Display Name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
          />
          <input
            required
            type="number"
            min="0"
            placeholder="Monthly (BDT)"
            value={newMonthlyBdt}
            onChange={(e) => setNewMonthlyBdt(e.target.value)}
            className="h-10 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
          />
          <input
            required
            type="number"
            min="0"
            placeholder="Yearly (BDT)"
            value={newYearlyBdt}
            onChange={(e) => setNewYearlyBdt(e.target.value)}
            className="h-10 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
          />
          <input
            required
            type="number"
            min="1"
            placeholder="Max Branches"
            value={newBranches}
            onChange={(e) => setNewBranches(e.target.value)}
            className="h-10 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
          />
          <div className="flex gap-2">
            <input
              required
              type="number"
              min="1"
              placeholder="Max Tables"
              value={newTables}
              onChange={(e) => setNewTables(e.target.value)}
              className="h-10 flex-1 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
            />
            <button type="submit" className="h-10 rounded-xl bg-zinc-900 px-4 text-xs font-semibold text-white">
              Create
            </button>
          </div>
        </form>
      )}

      {editingPlan && (
        <form onSubmit={savePlanEdit} className="space-y-3 rounded-2xl border border-orange-300 bg-orange-50/40 p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-zinc-900">Edit Plan: {editingPlan.name}</h3>
            <button type="button" onClick={() => setEditingPlan(null)} className="text-xs text-zinc-500 hover:underline">
              Cancel
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-4 text-xs">
            <div>
              <label className="text-zinc-600">Monthly (BDT)</label>
              <input
                type="number"
                value={editMonthlyBdt}
                onChange={(e) => setEditMonthlyBdt(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono"
              />
            </div>
            <div>
              <label className="text-zinc-600">Yearly (BDT)</label>
              <input
                type="number"
                value={editYearlyBdt}
                onChange={(e) => setEditYearlyBdt(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono"
              />
            </div>
            <div>
              <label className="text-zinc-600">Max Tables</label>
              <input
                type="number"
                value={editTables}
                onChange={(e) => setEditTables(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono"
              />
            </div>
            <div>
              <label className="text-zinc-600">Max Branches</label>
              <input
                type="number"
                value={editBranches}
                onChange={(e) => setEditBranches(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono"
              />
            </div>
            <div>
              <label className="text-zinc-600">Max Staff</label>
              <input
                type="number"
                value={editStaff}
                onChange={(e) => setEditStaff(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono"
              />
            </div>
            <div>
              <label className="text-zinc-600">Max Menu Items</label>
              <input
                type="number"
                value={editItems}
                onChange={(e) => setEditItems(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono"
              />
            </div>
            <div>
              <label className="text-zinc-600">Monthly Orders</label>
              <input
                type="number"
                value={editOrders}
                onChange={(e) => setEditOrders(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono"
              />
            </div>
            <div>
              <label className="text-zinc-600">Status</label>
              <select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as 'active' | 'archived')}
                className="mt-1 h-9 w-full rounded-lg border border-zinc-300 bg-white px-2.5"
              >
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="min-h-[36px] rounded-xl bg-[#C2410C] px-4 text-xs font-semibold text-white">
              Save Plan Changes
            </button>
          </div>
        </form>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {plans.map((p) => (
          <div key={p.id} className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-zinc-900">{p.name}</h3>
                <div className="flex gap-1.5">
                  <StatusBadge tone="accent">{p.code}</StatusBadge>
                  {p.status === 'archived' && <StatusBadge tone="danger">archived</StatusBadge>}
                </div>
              </div>
              <p className="mt-3 font-mono text-2xl font-bold text-zinc-900">
                {fmt(p.monthly_price_poisha)}
                <span className="text-xs font-normal text-zinc-500"> / mo</span>
              </p>
              <p className="text-xs text-zinc-500">
                Yearly {fmt(p.yearly_price_poisha)} · {p.subscriber_count} tenant(s)
              </p>
              <ul className="mt-4 space-y-1.5 border-t border-zinc-100 pt-4 text-xs text-zinc-600">
                <li>Up to {p.max_tables} tables · {p.max_branches} branches</li>
                <li>Up to {p.max_staff} staff · {p.max_menu_items} items</li>
                <li>{p.monthly_order_limit.toLocaleString()} monthly orders</li>
              </ul>
            </div>
            <button
              onClick={() => startEdit(p)}
              className="mt-4 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit Pricing & Limits
            </button>
          </div>
        ))}
      </div>

      {/* Platform Coupons */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <Tag className="h-4 w-4 text-[#C2410C]" />
          <h3 className="text-sm font-bold text-zinc-900">Platform Promo Coupons ({coupons.length})</h3>
        </div>
        <form onSubmit={createCoupon} className="mt-3 grid gap-2 sm:grid-cols-5">
          <input
            required
            placeholder="Code (e.g. PILOT50)"
            value={cpCode}
            onChange={(e) => setCpCode(e.target.value)}
            className="h-9 rounded-xl border border-zinc-300 px-3 font-mono text-xs uppercase"
          />
          <select
            value={cpType}
            onChange={(e) => setCpType(e.target.value as typeof cpType)}
            className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
          >
            <option value="percentage">% Discount</option>
            <option value="fixed_poisha">Fixed BDT Off</option>
            <option value="trial_extension_days">Extra Trial Days</option>
          </select>
          <input
            required
            type="number"
            min="1"
            placeholder={cpType === 'percentage' ? '% off' : cpType === 'fixed_poisha' ? 'BDT off' : 'Days'}
            value={cpValue}
            onChange={(e) => setCpValue(e.target.value)}
            className="h-9 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
          />
          <input
            type="number"
            min="1"
            placeholder="Max uses (optional)"
            value={cpMaxRedemptions}
            onChange={(e) => setCpMaxRedemptions(e.target.value)}
            className="h-9 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
          />
          <button type="submit" className="h-9 rounded-xl bg-zinc-900 px-3 text-xs font-semibold text-white">
            Create Coupon
          </button>
        </form>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {coupons.map((c) => (
            <div key={c.id} className="flex items-center justify-between rounded-xl border border-zinc-100 p-3 text-xs">
              <div>
                <p className="font-mono font-bold text-zinc-900">{c.code}</p>
                <p className="text-zinc-500">
                  {c.discount_type === 'percentage'
                    ? `${c.discount_value}% off`
                    : c.discount_type === 'fixed_poisha'
                      ? `${fmt(c.discount_value)} off`
                      : `+${c.discount_value} days`}{' '}
                  · {c.redemption_count}
                  {c.max_redemptions ? `/${c.max_redemptions}` : ''} used
                </p>
              </div>
              <button
                onClick={() => toggleCoupon(c.id, !c.is_active)}
                className={`rounded-lg px-2.5 py-1 font-semibold ${
                  c.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-500'
                }`}
              >
                {c.is_active ? 'Active' : 'Disabled'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

interface SubRow {
  id: string;
  restaurant_name: string;
  restaurant_slug: string;
  plan_code: string;
  plan_name: string;
  billing_cycle: string;
  status: string;
  is_comp: boolean;
  current_period_end: string;
  grace_ends_at: string | null;
}

interface InvoiceRow {
  id: string;
  invoice_number: string;
  restaurant_name: string;
  discount_poisha: number | string;
  total_poisha: number | string;
  status: string;
  created_at: string;
}

export function SubscriptionsInvoicesPanel() {
  const [summary, setSummary] = useState<{
    activeCount: number;
    trialCount: number;
    graceCount: number;
    expiredCount: number;
    compedCount: number;
    expiring7dCount: number;
    mrrPoisha: number;
    arrPoisha: number;
  } | null>(null);
  const [subs, setSubs] = useState<SubRow[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
    const res = await fetch(`/api/super-admin/subscriptions${qs}`);
    if (res.ok) {
      const d = await res.json();
      setSummary(d.summary);
      setSubs(d.subscriptions || []);
      setInvoices(d.invoices || []);
    }
    setLoading(false);
  }, [statusFilter]);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  async function subAction(
    subscriptionId: string,
    action: 'renew' | 'set_grace' | 'cancel' | 'reactivate' | 'apply_coupon',
    extra: Record<string, unknown> = {}
  ) {
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/subscriptions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscriptionId, action, ...extra }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Subscription action failed');
    else {
      setMsg(`Subscription ${action} succeeded.`);
      load();
    }
  }

  async function runSweep() {
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'run_sweep' }),
    });
    const d = await res.json();
    if (res.ok) {
      setMsg(`Lifecycle sweep complete: ${d.movedToGrace} moved to grace, ${d.movedToExpired} expired.`);
      load();
    }
  }

  if (loading) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;

  return (
    <div className="space-y-6">
      {err && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">{err}</div>}
      {msg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{msg}</div>}

      {summary && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-xs text-zinc-500">MRR / ARR</p>
            <p className="mt-1 font-mono text-xl font-bold text-zinc-900">{fmt(summary.mrrPoisha)}</p>
            <p className="text-xs text-zinc-500">ARR {fmt(summary.arrPoisha)}</p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-xs text-zinc-500">Active & Trial</p>
            <p className="mt-1 font-mono text-xl font-bold text-emerald-700">
              {summary.activeCount} active · {summary.trialCount} trial
            </p>
            <p className="text-xs text-zinc-500">{summary.compedCount} comped</p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-xs text-zinc-500">Grace & Expired</p>
            <p className="mt-1 font-mono text-xl font-bold text-amber-700">
              {summary.graceCount} grace · {summary.expiredCount} inactive
            </p>
            <p className="text-xs text-zinc-500">{summary.expiring7dCount} expiring within 7d</p>
          </div>
          <div className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-xs text-zinc-500">Billing Lifecycle</p>
            <button
              onClick={runSweep}
              className="mt-2 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              <Play className="h-3.5 w-3.5" />
              Run Expiry / Grace Sweep
            </button>
          </div>
        </div>
      )}

      {/* Filter & Subscriptions Table */}
      <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-bold text-zinc-900">
            <CreditCard className="h-4 w-4 text-[#C2410C]" />
            Tenant Subscriptions ({subs.length})
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
          >
            <option value="">All Statuses</option>
            <option value="active">Active</option>
            <option value="trial">Trial</option>
            <option value="grace">Grace</option>
            <option value="expired">Expired</option>
            <option value="cancelled">Cancelled</option>
            <option value="suspended">Suspended</option>
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-50 font-semibold uppercase text-zinc-500">
              <tr>
                <th className="px-4 py-2.5">Restaurant</th>
                <th className="px-4 py-2.5">Plan & Cycle</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Period End</th>
                <th className="px-4 py-2.5 text-right">Lifecycle Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {subs.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-zinc-900">{s.restaurant_name}</p>
                    <p className="text-zinc-500">/{s.restaurant_slug}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-semibold text-zinc-800">{s.plan_name}</span> ({s.billing_cycle})
                    {s.is_comp && <span className="ml-1 text-[#C2410C]">· Comp</span>}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge tone={orderStatusTone(s.status)}>{s.status}</StatusBadge>
                  </td>
                  <td className="px-4 py-3 font-mono text-zinc-600">
                    {new Date(s.current_period_end).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      <button
                        onClick={() => subAction(s.id, 'renew')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 font-semibold text-white hover:bg-emerald-800"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Renew
                      </button>
                      <button
                        onClick={() => subAction(s.id, 'set_grace', { graceDays: 3 })}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-200 px-2.5 py-1 font-semibold text-amber-800 hover:bg-amber-50"
                      >
                        <Clock className="h-3 w-3" />
                        3d Grace
                      </button>
                      <button
                        onClick={() => {
                          const code = window.prompt('Platform coupon code:');
                          if (code) subAction(s.id, 'apply_coupon', { couponCode: code });
                        }}
                        className="rounded-lg border border-zinc-200 px-2.5 py-1 font-semibold text-zinc-700 hover:bg-zinc-50"
                      >
                        Coupon
                      </button>
                      {s.status !== 'cancelled' ? (
                        <button
                          onClick={() => subAction(s.id, 'cancel', { reason: 'Cancelled via billing console' })}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          <Ban className="h-3 w-3" />
                          Cancel
                        </button>
                      ) : (
                        <button
                          onClick={() => subAction(s.id, 'reactivate')}
                          className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 px-2.5 py-1 font-semibold text-white"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Reactivate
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

      {/* Platform Invoices */}
      <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
        <div className="border-b border-zinc-200 px-4 py-3 text-sm font-bold text-zinc-900">
          Recent Platform Invoices ({invoices.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-50 font-semibold uppercase text-zinc-500">
              <tr>
                <th className="px-4 py-2.5">Invoice #</th>
                <th className="px-4 py-2.5">Restaurant</th>
                <th className="px-4 py-2.5">Discount</th>
                <th className="px-4 py-2.5">Total</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {invoices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-zinc-400">
                    No subscription invoices generated yet.
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold text-zinc-900">{inv.invoice_number}</td>
                    <td className="px-4 py-2.5 text-zinc-700">{inv.restaurant_name}</td>
                    <td className="px-4 py-2.5 font-mono text-zinc-500">{fmt(inv.discount_poisha)}</td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-zinc-900">{fmt(inv.total_poisha)}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge tone={orderStatusTone(inv.status)}>{inv.status}</StatusBadge>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-zinc-500">
                      {new Date(inv.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
