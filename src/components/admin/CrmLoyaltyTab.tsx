'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { Gift, Users, Award, Plus, RefreshCw, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { StatusBadge } from '@/components/ui/Badge';

function fmtBdt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

interface CrmData {
  crm: {
    kpi: {
      totalCustomers: number;
      repeatCustomers: number;
      repeatRatePct: number;
      verifiedCustomers: number;
      optedInCustomers: number;
      totalLtvPoisha: number;
      avgOrderValuePoisha: number;
    };
    customers: Array<{
      id: string;
      display_name: string | null;
      phone: string | null;
      email: string | null;
      marketing_opt_in: boolean;
      total_orders: number;
      total_spent_poisha: number;
      is_verified_customer: boolean;
      points_balance: number;
      lifetime_points: number;
      tier: string;
    }>;
  };
  program: {
    is_active: boolean;
    earn_mode: 'spend' | 'visits' | 'orders';
    points_per_100_bdt: number;
    points_per_visit: number;
    point_value_poisha: number;
    min_redeem_points: number;
    max_discount_percent: number;
    reward_expiry_days: number;
    silver_threshold_points: number;
    gold_threshold_points: number;
    min_order_poisha_for_earn: number;
  };
  rewards: Array<{
    id: string;
    name: string;
    description: string | null;
    points_required: number;
    reward_type: string;
    reward_value: number;
    is_active: boolean;
  }>;
  transactions: Array<{
    id: string;
    tx_type: string;
    points_delta: number;
    note: string | null;
    customer_name: string | null;
    created_at: string;
  }>;
}

export function CrmLoyaltyTab() {
  const [segment, setSegment] = useState<'all' | 'repeat' | 'vip' | 'verified' | 'opted_in'>('all');
  const [data, setData] = useState<CrmData | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Program form
  const [isActive, setIsActive] = useState(false);
  const [earnMode, setEarnMode] = useState<'spend' | 'visits' | 'orders'>('spend');
  const [ptsPer100, setPtsPer100] = useState('10');
  const [ptsPerVisit, setPtsPerVisit] = useState('25');
  const [minRedeem, setMinRedeem] = useState('50');
  const [expiryDays, setExpiryDays] = useState('180');
  const [silverPts, setSilverPts] = useState('500');
  const [goldPts, setGoldPts] = useState('2000');

  // New reward form
  const [rewName, setRewName] = useState('');
  const [rewPts, setRewPts] = useState('100');
  const [rewType, setRewType] = useState<'discount_poisha' | 'discount_percent' | 'free_item'>('discount_poisha');
  const [rewVal, setRewVal] = useState('10000');

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/restaurant/loyalty?segment=${segment}`);
      if (res.ok) {
        const j: CrmData = await res.json();
        setData(j);
        setIsActive(j.program.is_active);
        setEarnMode(j.program.earn_mode);
        setPtsPer100(String(j.program.points_per_100_bdt));
        setPtsPerVisit(String(j.program.points_per_visit));
        setMinRedeem(String(j.program.min_redeem_points));
        setExpiryDays(String(j.program.reward_expiry_days));
        setSilverPts(String(j.program.silver_threshold_points));
        setGoldPts(String(j.program.gold_threshold_points));
      }
    } finally {
      setLoading(false);
    }
  }, [segment]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (active) await load();
    })();
    return () => {
      active = false;
    };
  }, [load]);

  async function saveProgram(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch('/api/restaurant/loyalty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_program',
        isActive,
        earnMode,
        pointsPer100Bdt: Number(ptsPer100),
        pointsPerVisit: Number(ptsPerVisit),
        pointValuePoisha: data?.program.point_value_poisha ?? 100,
        minRedeemPoints: Number(minRedeem),
        maxDiscountPercent: data?.program.max_discount_percent ?? 30,
        rewardExpiryDays: Number(expiryDays),
        silverThresholdPoints: Number(silverPts),
        goldThresholdPoints: Number(goldPts),
        minOrderPoishaForEarn: Number(data?.program.min_order_poisha_for_earn ?? 0),
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Failed to update loyalty program' });
      return;
    }
    setMsg({ type: 'ok', text: 'Loyalty program rules saved.' });
    await load();
  }

  async function createReward(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch('/api/restaurant/loyalty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_reward',
        name: rewName,
        pointsRequired: Number(rewPts),
        rewardType: rewType,
        rewardValue: Number(rewVal),
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Could not create reward' });
      return;
    }
    setRewName('');
    setMsg({ type: 'ok', text: 'Reward created.' });
    await load();
  }

  async function adjustPoints(customerId: string, delta: number) {
    setMsg(null);
    const res = await fetch('/api/restaurant/loyalty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'adjust_points',
        customerId,
        pointsDelta: delta,
        note: delta > 0 ? 'Admin bonus points' : 'Admin points correction',
        idempotencyKey: `adj-${customerId}-${crypto.randomUUID()}`,
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Adjustment failed' });
      return;
    }
    setMsg({ type: 'ok', text: `Adjusted ${delta > 0 ? '+' : ''}${delta} pts.` });
    await load();
  }

  async function runExpiry() {
    setMsg(null);
    const res = await fetch('/api/restaurant/loyalty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'run_expiry' }),
    });
    const j = await res.json();
    if (res.ok) {
      setMsg({ type: 'ok', text: `Expired ${j.totalExpired} overdue points.` });
      await load();
    }
  }

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-[#0F766E]" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-zinc-900">Customer CRM &amp; Loyalty Rewards</h2>
          <p className="text-xs text-zinc-500">
            Tenant-isolated customer segmentation, lifetime value, points rules, and rewards.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={runExpiry}
            className="min-h-[36px] rounded-xl border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
          >
            Run Points Expiry
          </button>
          <button
            type="button"
            onClick={load}
            className="inline-flex min-h-[36px] items-center rounded-xl border border-zinc-200 bg-white px-3 text-xs text-zinc-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            msg.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {msg.type === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-[11px] font-medium text-zinc-500">Total CRM Customers</div>
              <div className="mt-1 text-2xl font-bold text-zinc-900">{data.crm.kpi.totalCustomers}</div>
              <div className="text-[11px] text-zinc-500">{data.crm.kpi.verifiedCustomers} verified</div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-[11px] font-medium text-zinc-500">Repeat Customers</div>
              <div className="mt-1 text-2xl font-bold text-[#0F766E]">{data.crm.kpi.repeatCustomers}</div>
              <div className="text-[11px] text-zinc-500">{data.crm.kpi.repeatRatePct}% repeat rate</div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-[11px] font-medium text-zinc-500">Customer Lifetime Value</div>
              <div className="mt-1 text-2xl font-bold text-zinc-900">{fmtBdt(data.crm.kpi.totalLtvPoisha)}</div>
              <div className="text-[11px] text-zinc-500">Avg order: {fmtBdt(data.crm.kpi.avgOrderValuePoisha)}</div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-[11px] font-medium text-zinc-500">Campaign Opted-In</div>
              <div className="mt-1 text-2xl font-bold text-zinc-900">{data.crm.kpi.optedInCustomers}</div>
              <div className="text-[11px] text-zinc-500">Eligible with verified email</div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <form onSubmit={saveProgram} className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                  <Award className="h-4 w-4 text-[#0F766E]" /> Loyalty Program Rules
                </h3>
                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                  Program Active
                </label>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  <label className="text-[11px] text-zinc-500">Earn Mode</label>
                  <select value={earnMode} onChange={(e) => setEarnMode(e.target.value as 'spend' | 'visits' | 'orders')} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2 text-xs">
                    <option value="spend">Per ৳100 Spend</option>
                    <option value="visits">Per Visit</option>
                    <option value="orders">Per Order</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-zinc-500">Pts / ৳100</label>
                  <input type="number" value={ptsPer100} onChange={(e) => setPtsPer100(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-500">Pts / Visit</label>
                  <input type="number" value={ptsPerVisit} onChange={(e) => setPtsPerVisit(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-4">
                <div>
                  <label className="text-[11px] text-zinc-500">Min Redeem</label>
                  <input type="number" value={minRedeem} onChange={(e) => setMinRedeem(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-500">Expiry (days)</label>
                  <input type="number" value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-500">Silver Pts</label>
                  <input type="number" value={silverPts} onChange={(e) => setSilverPts(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-500">Gold Pts</label>
                  <input type="number" value={goldPts} onChange={(e) => setGoldPts(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
                </div>
              </div>
              <button type="submit" className="min-h-[38px] rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white">
                Save Loyalty Rules
              </button>
            </form>

            <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <Gift className="h-4 w-4 text-[#0F766E]" /> Rewards Catalog
              </h3>
              <form onSubmit={createReward} className="grid gap-2 sm:grid-cols-4">
                <input required placeholder="Reward name" value={rewName} onChange={(e) => setRewName(e.target.value)} className="h-9 rounded-lg border border-zinc-300 px-2.5 text-xs sm:col-span-2" />
                <input required type="number" placeholder="Pts" value={rewPts} onChange={(e) => setRewPts(e.target.value)} className="h-9 rounded-lg border border-zinc-300 px-2.5 text-xs" />
                <select value={rewType} onChange={(e) => setRewType(e.target.value as 'discount_poisha' | 'discount_percent' | 'free_item')} className="h-9 rounded-lg border border-zinc-300 px-2 text-xs">
                  <option value="discount_poisha">Fixed Poisha</option>
                  <option value="discount_percent">Percent %</option>
                  <option value="free_item">Free Item</option>
                </select>
                <input required type="number" placeholder="Value" value={rewVal} onChange={(e) => setRewVal(e.target.value)} className="h-9 rounded-lg border border-zinc-300 px-2.5 text-xs" />
                <button type="submit" className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-[#0F766E] px-3 text-xs font-semibold text-white sm:col-span-3">
                  <Plus className="h-3.5 w-3.5" /> Add Reward
                </button>
              </form>
              <div className="space-y-1.5">
                {data.rewards.map((r) => (
                  <div key={r.id} className="flex items-center justify-between rounded-xl border border-zinc-200 px-3 py-2 text-xs">
                    <div>
                      <span className="font-semibold text-zinc-900">{r.name}</span>{' '}
                      <span className="text-zinc-500">· {r.points_required} pts</span>
                    </div>
                    <StatusBadge tone={r.is_active ? 'success' : 'neutral'}>
                      {r.is_active ? 'Active' : 'Paused'}
                    </StatusBadge>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <Users className="h-4 w-4 text-[#0F766E]" /> Customer Directory &amp; Segmentation
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {(['all', 'repeat', 'vip', 'verified', 'opted_in'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSegment(s)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold capitalize ${
                      segment === s ? 'bg-[#0F766E] text-white' : 'border border-zinc-200 text-zinc-600'
                    }`}
                  >
                    {s.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-200 text-[11px] uppercase text-zinc-500">
                  <tr>
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3">Tier</th>
                    <th className="py-2 pr-3">Points</th>
                    <th className="py-2 pr-3">Orders / LTV</th>
                    <th className="py-2">Adjust Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {data.crm.customers.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 pr-3">
                        <div className="font-semibold text-zinc-900">{c.display_name || 'Customer'}</div>
                        <div className="text-[11px] text-zinc-500">{c.email || c.phone || '—'}</div>
                      </td>
                      <td className="py-2 pr-3">
                        <StatusBadge tone={c.tier === 'gold' ? 'warning' : c.tier === 'silver' ? 'info' : 'neutral'}>
                          {c.tier}
                        </StatusBadge>
                      </td>
                      <td className="py-2 pr-3 font-mono font-semibold">{c.points_balance}</td>
                      <td className="py-2 pr-3 font-mono">
                        {c.total_orders} · {fmtBdt(c.total_spent_poisha)}
                      </td>
                      <td className="py-2">
                        <div className="flex gap-1.5">
                          <button type="button" onClick={() => adjustPoints(c.id, 50)} className="rounded border border-zinc-300 px-2 py-0.5 text-[11px] font-semibold">
                            +50
                          </button>
                          <button type="button" onClick={() => adjustPoints(c.id, -50)} className="rounded border border-zinc-300 px-2 py-0.5 text-[11px] font-semibold">
                            -50
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
