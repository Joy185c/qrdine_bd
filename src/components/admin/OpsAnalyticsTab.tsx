'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { Download, Loader2, Tag, Package, Users, MessageSquare, CreditCard, Palette, UserPlus, GitBranch, Upload, X } from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';

function fmt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

export function AnalyticsPanel() {
  const [days, setDays] = useState(14);
  const [data, setData] = useState<{
    summary: {
      grossSalesPoisha: number;
      netSalesPoisha: number;
      discountsPoisha: number;
      refundsPoisha: number;
      orderCount: number;
      completedCount: number;
      cancelledCount: number;
      avgOrderValuePoisha: number;
      avgPrepMinutes: number;
      estimatedProfitPoisha: number | null;
      profitIsEstimate: boolean;
    };
    dailyTrend: Array<{ date: string; orders: number; revenue_poisha: number | string }>;
    itemPerformance: Array<{ name: string; qty_sold: number; revenue_poisha: number | string }>;
    insights: Array<{ type: string; title: string; detail: string }>;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const id = setTimeout(() => {
      setLoading(true);
      fetch(`/api/restaurant/analytics?days=${days}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setData(d))
        .finally(() => setLoading(false));
    }, 0);
    return () => clearTimeout(id);
  }, [days]);

  if (loading) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;
  if (!data) return <p className="text-sm text-zinc-500">Analytics unavailable for your role.</p>;

  const s = data.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`min-h-[36px] rounded-xl px-3 text-xs font-semibold ${
                days === d ? 'bg-zinc-900 text-white' : 'border border-zinc-200 bg-white text-zinc-700'
              }`}
            >
              Last {d}d
            </button>
          ))}
        </div>
        <a
          href={`/api/restaurant/analytics?days=${days}&export=csv`}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-50"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </a>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-200 bg-white p-4">
          <p className="text-xs text-zinc-500">Net Sales</p>
          <p className="mt-1 font-mono text-xl font-bold">{fmt(s.netSalesPoisha)}</p>
          <p className="mt-1 text-xs text-zinc-500">Gross {fmt(s.grossSalesPoisha)}</p>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-4">
          <p className="text-xs text-zinc-500">Orders & AOV</p>
          <p className="mt-1 font-mono text-xl font-bold">{s.orderCount}</p>
          <p className="mt-1 text-xs text-zinc-500">Avg {fmt(s.avgOrderValuePoisha)}</p>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-4">
          <p className="text-xs text-zinc-500">Completion / Prep</p>
          <p className="mt-1 font-mono text-xl font-bold">{s.avgPrepMinutes} min</p>
          <p className="mt-1 text-xs text-zinc-500">
            {s.completedCount} completed · {s.cancelledCount} cancelled
          </p>
        </div>
        {s.estimatedProfitPoisha !== null && (
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-xs text-zinc-500">Estimated Profit</p>
            <p className="mt-1 font-mono text-xl font-bold text-emerald-700">{fmt(s.estimatedProfitPoisha)}</p>
            <p className="mt-1 text-xs text-zinc-500">{s.profitIsEstimate ? 'Partial cost data' : 'Full cost tracked'}</p>
          </div>
        )}
      </div>

      {data.insights.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {data.insights.map((ins, i) => (
            <div key={i} className="rounded-2xl border border-orange-200 bg-orange-50/70 p-4">
              <p className="text-xs font-bold text-orange-950">{ins.title}</p>
              <p className="mt-1 text-xs text-orange-800">{ins.detail}</p>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h3 className="text-sm font-bold text-zinc-900">Top Selling Items</h3>
          <div className="mt-3 space-y-2.5">
            {data.itemPerformance.map((it) => (
              <div key={it.name} className="flex items-center justify-between text-xs">
                <span className="font-medium text-zinc-800">{it.name}</span>
                <span className="font-mono text-zinc-600">
                  {it.qty_sold} sold · <strong className="text-zinc-900">{fmt(it.revenue_poisha)}</strong>
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h3 className="text-sm font-bold text-zinc-900">Daily Revenue Trend</h3>
          <div className="mt-3 space-y-2">
            {data.dailyTrend.map((d) => (
              <div key={d.date} className="flex items-center justify-between text-xs">
                <span className="font-mono text-zinc-600">{d.date}</span>
                <span className="font-mono text-zinc-800">
                  {d.orders} orders · <strong>{fmt(d.revenue_poisha)}</strong>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function MarketingInventoryPanel() {
  const [coupons, setCoupons] = useState<Array<{ id: string; code: string; title: string; discount_type: string; discount_value: number; is_active: boolean }>>([]);
  const [invItems, setInvItems] = useState<Array<{ id: string; name: string; unit: string; current_stock: number; min_threshold: number }>>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; display_name: string | null; phone: string | null; email: string | null; marketing_opt_in: boolean; total_orders: number; total_spent_poisha: number; is_verified_customer: boolean }>>([]);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [pct, setPct] = useState('10');

  const [invName, setInvName] = useState('');
  const [invQty, setInvQty] = useState('20');

  const load = useCallback(async () => {
    const [mRes, iRes, cRes] = await Promise.all([
      fetch('/api/restaurant/marketing'),
      fetch('/api/restaurant/inventory'),
      fetch('/api/restaurant/customers'),
    ]);
    if (mRes.ok) {
      const md = await mRes.json();
      setCoupons(md.coupons || []);
    }
    if (iRes.ok) {
      const id = await iRes.json();
      setInvItems(id.items || []);
    }
    if (cRes.ok) {
      const cd = await cRes.json();
      setCustomers(cd.customers || []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  async function addCoupon(e: React.FormEvent) {
    e.preventDefault();
    await fetch('/api/restaurant/marketing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_coupon',
        code,
        title,
        discountType: 'percentage',
        discountValue: Number(pct) || 10,
      }),
    });
    setCode('');
    setTitle('');
    load();
  }

  async function addInventoryItem(e: React.FormEvent) {
    e.preventDefault();
    await fetch('/api/restaurant/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_item',
        name: invName,
        unit: 'pcs',
        currentStock: Number(invQty) || 10,
        minThreshold: 5,
      }),
    });
    setInvName('');
    load();
  }

  if (loading) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Coupons */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <Tag className="h-4 w-4 text-[#C2410C]" />
          <h3 className="text-sm font-bold text-zinc-900">Promo Coupons</h3>
        </div>
        <form onSubmit={addCoupon} className="mt-3 flex flex-wrap gap-2">
          <input
            required
            placeholder="CODE15"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            className="h-9 w-28 rounded-xl border border-zinc-300 px-3 font-mono text-xs uppercase"
          />
          <input
            required
            placeholder="Offer title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="h-9 flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
          />
          <input
            required
            type="number"
            min="1"
            max="90"
            value={pct}
            onChange={(e) => setPct(e.target.value)}
            className="h-9 w-16 rounded-xl border border-zinc-300 px-2 text-xs"
          />
          <button type="submit" className="h-9 rounded-xl bg-zinc-900 px-3 text-xs font-semibold text-white">
            Add %
          </button>
        </form>
        <div className="mt-4 space-y-2">
          {coupons.map((c) => (
            <div key={c.id} className="flex items-center justify-between rounded-xl border border-zinc-100 p-2.5 text-xs">
              <div>
                <span className="font-mono font-bold text-zinc-900">{c.code}</span> · {c.title}
              </div>
              <StatusBadge tone={c.is_active ? 'success' : 'neutral'}>
                {c.discount_type === 'percentage' ? `${c.discount_value}%` : fmt(c.discount_value)}
              </StatusBadge>
            </div>
          ))}
        </div>
      </div>

      {/* Inventory */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <Package className="h-4 w-4 text-[#C2410C]" />
          <h3 className="text-sm font-bold text-zinc-900">Inventory & Stock Alerts</h3>
        </div>
        <form onSubmit={addInventoryItem} className="mt-3 flex gap-2">
          <input
            required
            placeholder="Ingredient / item"
            value={invName}
            onChange={(e) => setInvName(e.target.value)}
            className="h-9 flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
          />
          <input
            required
            type="number"
            value={invQty}
            onChange={(e) => setInvQty(e.target.value)}
            className="h-9 w-20 rounded-xl border border-zinc-300 px-3 text-xs"
          />
          <button type="submit" className="h-9 rounded-xl bg-[#C2410C] px-3 text-xs font-semibold text-white">
            Add Stock
          </button>
        </form>
        <div className="mt-4 space-y-2">
          {invItems.map((it) => {
            const low = Number(it.current_stock) <= Number(it.min_threshold);
            return (
              <div key={it.id} className="flex items-center justify-between rounded-xl border border-zinc-100 p-2.5 text-xs">
                <span className="font-medium text-zinc-900">{it.name}</span>
                <StatusBadge tone={low ? 'danger' : 'success'}>
                  {it.current_stock} {it.unit}
                </StatusBadge>
              </div>
            );
          })}
        </div>
      </div>

      {/* Shop Customers (Tenant-Isolated) */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5 lg:col-span-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-zinc-900">Registered Shop Customers ({customers.length})</h3>
          <span className="text-[11px] text-zinc-500">
            Verified &amp; opted-in customers are eligible for Email Center campaigns
          </span>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-200 text-[11px] uppercase text-zinc-500">
              <tr>
                <th className="py-2 pr-3">Customer</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Orders</th>
                <th className="py-2 pr-3">Spent</th>
                <th className="py-2">Marketing Consent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-5 text-center text-zinc-400">
                    No linked customer profiles yet.
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 pr-3">
                      <div className="font-semibold text-zinc-900">{c.display_name || 'Guest'}</div>
                      <div className="text-[11px] text-zinc-500">{c.email || c.phone || '—'}</div>
                    </td>
                    <td className="py-2 pr-3">
                      <StatusBadge tone={c.is_verified_customer ? 'success' : 'warning'}>
                        {c.is_verified_customer ? 'Verified' : 'Unverified'}
                      </StatusBadge>
                    </td>
                    <td className="py-2 pr-3 font-mono">{c.total_orders}</td>
                    <td className="py-2 pr-3 font-mono">{fmt(c.total_spent_poisha)}</td>
                    <td className="py-2">
                      <StatusBadge tone={c.marketing_opt_in ? 'info' : 'neutral'}>
                        {c.marketing_opt_in ? 'Opted In' : 'Opted Out'}
                      </StatusBadge>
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

export function StaffFeedbackPlanPanel() {
  const [staff, setStaff] = useState<Array<{ membership_id: string; full_name: string | null; email: string; role_code: string; status: string }>>([]);
  const [feedback, setFeedback] = useState<Array<{ id: string; token_number: string | null; food_rating: number; comment: string }>>([]);
  const [complaints, setComplaints] = useState<Array<{ id: string; token_number: string | null; subject: string; status: string }>>([]);
  const [subInfo, setSubInfo] = useState<{
    entitlements: {
      planName: string;
      planCode: string;
      status: string;
      maxTables: number;
      maxBranches: number;
      maxStaff: number;
      maxMenuItems: number;
      monthlyOrderLimit: number;
    };
    subscription?: { current_period_end: string; billing_cycle: string; is_comp: boolean } | null;
    usage: { tablesUsed: number; branchesUsed?: number; staffUsed: number; itemsUsed: number; ordersThisMonth: number };
    plans: Array<{ code: string; name: string; monthly_price_poisha: number; yearly_price_poisha: number }>;
  } | null>(null);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [subCouponCode, setSubCouponCode] = useState('');
  const [subMsg, setSubMsg] = useState('');
  const [subErr, setSubErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [staffMsg, setStaffMsg] = useState('');
  const [staffErr, setStaffErr] = useState('');

  // Invite Staff form
  const [invName, setInvName] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invPhone, setInvPhone] = useState('');
  const [invPass, setInvPass] = useState('');
  const [invRole, setInvRole] = useState<'manager' | 'cashier' | 'waiter' | 'kitchen'>('cashier');

  // Restaurant profile & branding
  const [brandName, setBrandName] = useState('');
  const [brandPhone, setBrandPhone] = useState('');
  const [brandAddress, setBrandAddress] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [uploadingAsset, setUploadingAsset] = useState<'banner' | 'logo' | null>(null);
  const [accentColor, setAccentColor] = useState('#C2410C');
  const [themePreset, setThemePreset] = useState<'minimal_editorial' | 'vibrant_fastfood' | 'cafe_modern'>('minimal_editorial');
  const [taxRatePct, setTaxRatePct] = useState('0');
  const [brandMsg, setBrandMsg] = useState('');
  const [brandErr, setBrandErr] = useState('');

  // Branches
  const [branches, setBranches] = useState<Array<{ id: string; code: string; name: string; city: string | null; is_main: boolean; is_active: boolean }>>([]);
  const [maxBranches, setMaxBranches] = useState(1);
  const [brCode, setBrCode] = useState('');
  const [brName, setBrName] = useState('');
  const [brCity, setBrCity] = useState('');
  const [brErr, setBrErr] = useState('');

  const load = useCallback(async () => {
    const [sRes, fRes, subRes, setRes, brRes] = await Promise.all([
      fetch('/api/restaurant/staff'),
      fetch('/api/restaurant/feedback'),
      fetch('/api/restaurant/subscription'),
      fetch('/api/restaurant/settings'),
      fetch('/api/restaurant/branches'),
    ]);
    if (sRes.ok) {
      const sd = await sRes.json();
      setStaff(sd.staff || []);
    }
    if (fRes.ok) {
      const fd = await fRes.json();
      setFeedback(fd.feedback || []);
      setComplaints(fd.complaints || []);
    }
    if (subRes.ok) {
      setSubInfo(await subRes.json());
    }
    if (setRes.ok) {
      const st = await setRes.json();
      if (st.restaurant) {
        setBrandName(st.restaurant.name || '');
        setBrandPhone(st.restaurant.phone || '');
        setBrandAddress(st.restaurant.address || '');
        setBannerUrl(st.restaurant.banner_url || '');
        setLogoUrl(st.restaurant.logo_url || '');
      }
      if (st.settings) {
        setAccentColor(st.settings.accent_color || '#C2410C');
        setThemePreset(st.settings.theme_preset || 'minimal_editorial');
        setTaxRatePct(String(Number(st.settings.tax_rate_bps || 0) / 100));
      }
    }
    if (brRes.ok) {
      const bd = await brRes.json();
      setBranches(bd.branches || []);
      setMaxBranches(bd.maxBranches ?? 1);
    }
    setLoading(false);
  }, []);

  async function addBranch(e: React.FormEvent) {
    e.preventDefault();
    setBrErr('');
    const res = await fetch('/api/restaurant/branches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: brCode, name: brName, city: brCity || undefined }),
    });
    const d = await res.json();
    if (!res.ok) setBrErr(d.error || 'Could not add branch');
    else {
      setBrCode('');
      setBrName('');
      setBrCity('');
      load();
    }
  }

  async function toggleBranch(branchId: string, isActive: boolean) {
    setBrErr('');
    const res = await fetch('/api/restaurant/branches', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branchId, isActive }),
    });
    const d = await res.json();
    if (!res.ok) setBrErr(d.error || 'Could not update branch');
    else load();
  }

  async function inviteStaffMember(e: React.FormEvent) {
    e.preventDefault();
    setStaffErr('');
    setStaffMsg('');
    const res = await fetch('/api/restaurant/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'invite',
        fullName: invName,
        email: invEmail,
        phone: invPhone,
        password: invPass,
        roleCode: invRole,
      }),
    });
    const d = await res.json();
    if (!res.ok) setStaffErr(d.error || 'Could not add staff');
    else {
      setStaffMsg(`Added ${invName} (${invRole}).`);
      setInvName('');
      setInvEmail('');
      setInvPhone('');
      setInvPass('');
      load();
    }
  }

  async function uploadBrandAsset(kind: 'banner' | 'logo', file: File | undefined) {
    if (!file) return;
    setUploadingAsset(kind);
    setBrandMsg('');
    setBrandErr('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/restaurant/upload', { method: 'POST', body: fd });
      const d = await res.json();
      if (!res.ok) {
        setBrandErr(d.error || 'Upload failed');
        return;
      }
      if (kind === 'banner') setBannerUrl(d.url);
      else setLogoUrl(d.url);
      setBrandMsg(`${kind === 'banner' ? 'Shop banner' : 'Shop logo'} uploaded. Click Save Branding & Settings to publish.`);
    } finally {
      setUploadingAsset(null);
    }
  }

  async function saveBrandingAndSettings(e: React.FormEvent) {
    e.preventDefault();
    setBrandMsg('');
    setBrandErr('');
    const profRes = await fetch('/api/restaurant/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'profile',
        name: brandName,
        phone: brandPhone,
        address: brandAddress,
        bannerUrl: bannerUrl.trim() || null,
        logoUrl: logoUrl.trim() || null,
      }),
    });
    if (!profRes.ok) {
      const d = await profRes.json().catch(() => ({}));
      setBrandErr(d.error || 'Could not save profile/banner');
      return;
    }
    await fetch('/api/restaurant/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'theme',
        accentColor,
        themePreset,
      }),
    });
    await fetch('/api/restaurant/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'checkout_rules',
        taxRateBps: Math.max(0, Math.min(5000, Math.round(Number(taxRatePct || 0) * 100))),
      }),
    });
    setBrandMsg('Profile, branding, and tax settings saved.');
    load();
  }

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  async function resolveComplaint(complaintId: string) {
    await fetch('/api/restaurant/feedback', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ complaintId, status: 'resolved', resolutionNotes: 'Resolved by management' }),
    });
    load();
  }

  async function switchPlan(planCode: string) {
    setSubErr('');
    setSubMsg('');
    const res = await fetch('/api/restaurant/subscription', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planCode,
        billingCycle,
        couponCode: subCouponCode.trim() || undefined,
      }),
    });
    const d = await res.json();
    if (!res.ok) setSubErr(d.error || 'Could not update subscription');
    else {
      setSubMsg(`Plan updated (${d.invoiceNumber}, ${fmt(d.totalPoisha)}).`);
      setSubCouponCode('');
      load();
    }
  }

  if (loading) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Staff Roster & Invite */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-5">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#C2410C]" />
            <h3 className="text-sm font-bold text-zinc-900">Team Members ({staff.length})</h3>
          </div>
          {staffErr && <p className="mt-2 text-xs text-rose-700">{staffErr}</p>}
          {staffMsg && <p className="mt-2 text-xs text-emerald-700">{staffMsg}</p>}
          <form onSubmit={inviteStaffMember} className="mt-3 grid gap-2 sm:grid-cols-2">
            <input
              required
              placeholder="Staff full name"
              value={invName}
              onChange={(e) => setInvName(e.target.value)}
              className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <input
              required
              type="email"
              placeholder="Staff email"
              value={invEmail}
              onChange={(e) => setInvEmail(e.target.value)}
              className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <input
              required
              placeholder="Phone"
              value={invPhone}
              onChange={(e) => setInvPhone(e.target.value)}
              className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <input
              required
              type="password"
              minLength={8}
              placeholder="Temp password (8+ chars)"
              value={invPass}
              onChange={(e) => setInvPass(e.target.value)}
              className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <select
              value={invRole}
              onChange={(e) => setInvRole(e.target.value as 'manager' | 'cashier' | 'waiter' | 'kitchen')}
              className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
            >
              <option value="cashier">Cashier (POS)</option>
              <option value="kitchen">Kitchen Staff (KDS)</option>
              <option value="waiter">Waiter</option>
              <option value="manager">Manager</option>
            </select>
            <button
              type="submit"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Add Staff
            </button>
          </form>
          <div className="mt-4 space-y-2">
            {staff.map((m) => (
              <div key={m.membership_id} className="flex items-center justify-between rounded-xl border border-zinc-100 p-2.5 text-xs">
                <div className="min-w-0 pr-2">
                  <p className="truncate font-semibold text-zinc-900">{m.full_name || m.email}</p>
                  <p className="truncate text-zinc-500">{m.email}</p>
                </div>
                <StatusBadge tone="accent">{m.role_code}</StatusBadge>
              </div>
            ))}
          </div>
        </div>

        {/* Feedback & Complaints */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-5">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[#C2410C]" />
            <h3 className="text-sm font-bold text-zinc-900">Guest Feedback & Complaints</h3>
          </div>
          <div className="mt-3 space-y-2">
            {complaints.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded-xl border border-rose-100 bg-rose-50/50 p-2.5 text-xs">
                <div>
                  <p className="font-semibold text-zinc-900">
                    {c.token_number ? `#${c.token_number} · ` : ''}
                    {c.subject}
                  </p>
                  <StatusBadge tone={orderStatusTone(c.status)}>{c.status}</StatusBadge>
                </div>
                {c.status !== 'resolved' && (
                  <button
                    onClick={() => resolveComplaint(c.id)}
                    className="rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-semibold text-white"
                  >
                    Resolve
                  </button>
                )}
              </div>
            ))}
            {feedback.map((f) => (
              <div key={f.id} className="rounded-xl border border-zinc-100 p-2.5 text-xs">
                <span className="font-semibold text-zinc-900">{f.food_rating}/5</span> · {f.comment}
              </div>
            ))}
            {complaints.length === 0 && feedback.length === 0 && (
              <p className="text-xs text-zinc-400">No feedback or complaints submitted yet.</p>
            )}
          </div>
        </div>
      </div>

      {/* Profile, Branding & Tax */}
      <form onSubmit={saveBrandingAndSettings} className="rounded-2xl border border-zinc-200 bg-white p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-[#C2410C]" />
            <h3 className="text-sm font-bold text-zinc-900">Restaurant Profile, Branding & Tax</h3>
          </div>
          {brandErr && <span className="text-xs font-medium text-rose-700">{brandErr}</span>}
          {brandMsg && <span className="text-xs font-medium text-emerald-700">{brandMsg}</span>}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="text-xs font-medium text-zinc-600">Restaurant Name</label>
            <input
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600">Contact Phone</label>
            <input
              value={brandPhone}
              onChange={(e) => setBrandPhone(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600">Address</label>
            <input
              value={brandAddress}
              onChange={(e) => setBrandAddress(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600">Theme Preset</label>
            <select
              value={themePreset}
              onChange={(e) => setThemePreset(e.target.value as 'minimal_editorial' | 'vibrant_fastfood' | 'cafe_modern')}
              className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
            >
              <option value="minimal_editorial">Minimal Editorial</option>
              <option value="vibrant_fastfood">Vibrant Fastfood</option>
              <option value="cafe_modern">Cafe Modern</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600">Brand Accent Hex</label>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="color"
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                className="h-10 w-12 rounded-lg border border-zinc-300 bg-white p-1"
              />
              <input
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                className="h-10 flex-1 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600">VAT / Tax (%)</label>
            <input
              type="number"
              min="0"
              max="50"
              step="0.5"
              value={taxRatePct}
              onChange={(e) => setTaxRatePct(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 font-mono text-xs"
            />
          </div>
        </div>

        {/* Shop Banner & Logo Upload */}
        <div className="mt-4 grid gap-4 border-t border-zinc-100 pt-4 sm:grid-cols-2">
          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-600">Customer Menu Banner (Wide 16:5)</label>
              {bannerUrl && (
                <button
                  type="button"
                  onClick={() => setBannerUrl('')}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:underline"
                >
                  <X className="h-3 w-3" /> Remove
                </button>
              )}
            </div>
            {bannerUrl && (
              <div className="mt-2 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100">
                <img src={bannerUrl} alt="Shop banner preview" className="h-24 w-full object-cover" />
              </div>
            )}
            <div className="mt-2 flex items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100">
                <Upload className="h-3.5 w-3.5" />
                {uploadingAsset === 'banner' ? 'Uploading...' : 'Upload Banner'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  disabled={uploadingAsset !== null}
                  onChange={(e) => void uploadBrandAsset('banner', e.target.files?.[0])}
                />
              </label>
              <input
                placeholder="Or paste https://... or /api/uploads/..."
                value={bannerUrl}
                onChange={(e) => setBannerUrl(e.target.value)}
                className="h-9 flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-600">Shop Logo (Square)</label>
              {logoUrl && (
                <button
                  type="button"
                  onClick={() => setLogoUrl('')}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:underline"
                >
                  <X className="h-3 w-3" /> Remove
                </button>
              )}
            </div>
            <div className="mt-2 flex items-center gap-3">
              {logoUrl && (
                <img src={logoUrl} alt="Shop logo preview" className="h-12 w-12 shrink-0 rounded-xl border border-zinc-200 object-cover" />
              )}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100">
                <Upload className="h-3.5 w-3.5" />
                {uploadingAsset === 'logo' ? 'Uploading...' : 'Upload Logo'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  disabled={uploadingAsset !== null}
                  onChange={(e) => void uploadBrandAsset('logo', e.target.files?.[0])}
                />
              </label>
              <input
                placeholder="Logo URL"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                className="h-9 flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
              />
            </div>
          </div>
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            className="min-h-[38px] rounded-xl bg-[#C2410C] px-4 text-xs font-semibold text-white hover:bg-[#9A3412]"
          >
            Save Branding & Settings
          </button>
        </div>
      </form>

      {/* Branches */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-[#C2410C]" />
            <h3 className="text-sm font-bold text-zinc-900">
              Restaurant Branches ({branches.filter((b) => b.is_active).length} / {maxBranches} active)
            </h3>
          </div>
          {brErr && <span className="text-xs font-medium text-rose-700">{brErr}</span>}
        </div>
        <form onSubmit={addBranch} className="mt-3 grid gap-2 sm:grid-cols-4">
          <input
            required
            placeholder="Code (e.g. GULSHAN)"
            value={brCode}
            onChange={(e) => setBrCode(e.target.value)}
            className="h-9 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
          />
          <input
            required
            placeholder="Branch Name"
            value={brName}
            onChange={(e) => setBrName(e.target.value)}
            className="h-9 rounded-xl border border-zinc-300 px-3 text-xs sm:col-span-2"
          />
          <div className="flex gap-2">
            <input
              placeholder="City"
              value={brCity}
              onChange={(e) => setBrCity(e.target.value)}
              className="h-9 flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <button type="submit" className="h-9 rounded-xl bg-zinc-900 px-3 text-xs font-semibold text-white">
              Add
            </button>
          </div>
        </form>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {branches.map((b) => (
            <div key={b.id} className="flex items-center justify-between rounded-xl border border-zinc-100 p-3 text-xs">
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
                  onClick={() => toggleBranch(b.id, !b.is_active)}
                  className="rounded-lg border border-zinc-200 px-2.5 py-1 font-semibold text-zinc-700 hover:bg-zinc-50"
                >
                  {b.is_active ? 'Deactivate' : 'Activate'}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Subscription & Usage */}
      {subInfo && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-[#C2410C]" />
                <h3 className="text-sm font-bold text-zinc-900">
                  Subscription Plan: {subInfo.entitlements.planName} ({subInfo.entitlements.status})
                </h3>
              </div>
              {subInfo.subscription && (
                <p className="mt-0.5 text-xs text-zinc-500">
                  Renews / expires {new Date(subInfo.subscription.current_period_end).toLocaleDateString()} ·{' '}
                  {subInfo.subscription.billing_cycle}
                </p>
              )}
            </div>
            <div className="font-mono text-xs text-zinc-500">
              Tables {subInfo.usage.tablesUsed}/{subInfo.entitlements.maxTables} · Branches{' '}
              {subInfo.usage.branchesUsed ?? 1}/{subInfo.entitlements.maxBranches} · Staff {subInfo.usage.staffUsed}/
              {subInfo.entitlements.maxStaff} · Orders {subInfo.usage.ordersThisMonth}/
              {subInfo.entitlements.monthlyOrderLimit}
            </div>
          </div>

          {subErr && <p className="mt-2 text-xs text-rose-700">{subErr}</p>}
          {subMsg && <p className="mt-2 text-xs text-emerald-700">{subMsg}</p>}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select
              value={billingCycle}
              onChange={(e) => setBillingCycle(e.target.value as 'monthly' | 'yearly')}
              className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
            >
              <option value="monthly">Monthly Billing</option>
              <option value="yearly">Yearly Billing</option>
            </select>
            <input
              placeholder="Promo coupon code (optional)"
              value={subCouponCode}
              onChange={(e) => setSubCouponCode(e.target.value)}
              className="h-9 rounded-xl border border-zinc-300 px-3 font-mono text-xs uppercase"
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {subInfo.plans.map((p) => {
              const current = p.code === subInfo.entitlements.planCode;
              const price = billingCycle === 'yearly' ? p.yearly_price_poisha : p.monthly_price_poisha;
              return (
                <div key={p.code} className="flex items-center justify-between rounded-xl border border-zinc-200 p-3 text-xs">
                  <div>
                    <p className="font-bold text-zinc-900">{p.name}</p>
                    <p className="font-mono text-zinc-500">
                      {fmt(price)}/{billingCycle === 'yearly' ? 'yr' : 'mo'}
                    </p>
                  </div>
                  <button
                    onClick={() => switchPlan(p.code)}
                    className="rounded-lg bg-zinc-900 px-3 py-1.5 font-semibold text-white hover:bg-zinc-800"
                  >
                    {current ? 'Renew' : 'Switch'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
