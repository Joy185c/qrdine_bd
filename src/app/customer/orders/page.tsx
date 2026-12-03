'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  QrCode, Loader2, LogOut, Receipt, Clock, ArrowRight, User, Calendar,
  ShieldCheck, CheckCircle2, AlertTriangle, Lock, Mail, Award, Gift,
} from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';

interface CustomerOrder {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_slug: string;
  token_number: string;
  status: string;
  payment_status: string;
  payment_method: string;
  total_poisha: number | string;
  created_at: string;
  estimated_ready_at: string | null;
}

interface CustomerBooking {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_slug: string;
  party_size: number;
  reserved_for: string;
  duration_minutes: number;
  status: string;
  table_number: string | null;
  table_name: string | null;
  notes: string | null;
}

interface ProfileData {
  identity: {
    userId: string;
    email: string | null;
    phone: string | null;
    isActive: boolean;
    emailVerifiedAt: string | null;
    isVerifiedCustomer: boolean;
  } | null;
  globalProfile: {
    full_name: string;
    whatsapp_number: string | null;
    preferred_language: string;
    default_city: string | null;
    dietary_notes: string | null;
  } | null;
  tenantProfiles: Array<{
    customer_id: string;
    restaurant_id: string;
    restaurant_name: string;
    restaurant_slug: string;
    display_name: string | null;
    marketing_opt_in: boolean;
    spice_preference: number | null;
    total_orders: number;
    total_spent_poisha: number;
  }>;
  sessions: Array<{
    id: string;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: string;
    isCurrent: boolean;
  }>;
}

function fmt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

interface LoyaltyWalletData {
  accounts: Array<{
    id: string;
    restaurant_id: string;
    restaurant_name: string;
    points_balance: number;
    lifetime_points: number;
    tier: string;
    program_active: boolean | null;
  }>;
  rewards: Array<{
    id: string;
    restaurant_id: string;
    restaurant_name: string;
    name: string;
    description: string | null;
    points_required: number;
  }>;
  redemptions: Array<{
    id: string;
    restaurant_name: string;
    reward_name: string;
    points_spent: number;
    voucher_code: string;
    status: string;
  }>;
  transactions: Array<{
    id: string;
    restaurant_name: string;
    tx_type: string;
    points_delta: number;
    note: string | null;
    created_at: string;
  }>;
}

export default function CustomerOrdersPage() {
  const router = useRouter();
  const [tab, setTab] = useState<'orders' | 'bookings' | 'rewards' | 'profile' | 'security'>('orders');
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [bookings, setBookings] = useState<CustomerBooking[]>([]);
  const [wallet, setWallet] = useState<LoyaltyWalletData | null>(null);
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Global profile form
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [defaultCity, setDefaultCity] = useState('');
  const [dietaryNotes, setDietaryNotes] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Security form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [deactivateText, setDeactivateText] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const meRes = await fetch('/api/auth/me');
      const me = await meRes.json();
      if (!me.authenticated) {
        router.replace('/login');
        return;
      }

      const [ordRes, bkRes, profRes, loyRes] = await Promise.all([
        fetch('/api/public/customer/orders'),
        fetch('/api/public/customer/bookings'),
        fetch('/api/public/customer/profile'),
        fetch('/api/public/customer/loyalty'),
      ]);

      if (ordRes.ok) {
        const d = await ordRes.json();
        setOrders(d.orders || []);
      }
      if (bkRes.ok) {
        const b = await bkRes.json();
        setBookings(b.bookings || []);
      }
      if (loyRes.ok) {
        setWallet(await loyRes.json());
      }
      if (profRes.ok) {
        const p: ProfileData = await profRes.json();
        setProfile(p);
        setFullName(p.globalProfile?.full_name ?? me.user.fullName ?? '');
        setPhone(p.identity?.phone ?? '');
        setWhatsapp(p.globalProfile?.whatsapp_number ?? '');
        setDefaultCity(p.globalProfile?.default_city ?? '');
        setDietaryNotes(p.globalProfile?.dietary_notes ?? '');
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (active) await loadAll();
    })();
    return () => {
      active = false;
    };
  }, [loadAll]);

  async function saveGlobalProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setMsg(null);
    try {
      const res = await fetch('/api/public/customer/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'global',
          fullName,
          phone: phone || null,
          whatsappNumber: whatsapp || null,
          defaultCity: defaultCity || null,
          dietaryNotes: dietaryNotes || null,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'Could not update profile');
      setMsg({ type: 'ok', text: 'Profile updated.' });
      await loadAll();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Update failed' });
    } finally {
      setSavingProfile(false);
    }
  }

  async function toggleTenantMarketing(restaurantId: string, nextOptIn: boolean) {
    setMsg(null);
    const res = await fetch('/api/public/customer/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scope: 'tenant',
        restaurantId,
        marketingOptIn: nextOptIn,
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Failed to update marketing consent' });
      return;
    }
    setMsg({
      type: 'ok',
      text: nextOptIn ? 'Subscribed to promotional emails for this restaurant.' : 'Unsubscribed from promotional emails for this restaurant.',
    });
    await loadAll();
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch('/api/public/customer/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'change_password', currentPassword, newPassword }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Password change failed' });
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setMsg({ type: 'ok', text: j.message || 'Password updated.' });
  }

  async function revokeOtherSessions() {
    setMsg(null);
    const res = await fetch('/api/public/customer/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'revoke_other_sessions' }),
    });
    const j = await res.json();
    if (res.ok) {
      setMsg({ type: 'ok', text: j.message || 'Sessions revoked.' });
      await loadAll();
    }
  }

  async function deactivateAccount(e: React.FormEvent) {
    e.preventDefault();
    if (deactivateText !== 'DEACTIVATE') return;
    const res = await fetch('/api/public/customer/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'deactivate_account', confirmText: 'DEACTIVATE' }),
    });
    if (res.ok) {
      router.replace('/login');
    }
  }

  async function redeemReward(restaurantId: string, rewardId: string) {
    setMsg(null);
    const res = await fetch('/api/public/customer/loyalty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        restaurantId,
        rewardId,
        idempotencyKey: `ui-redeem-${rewardId}-${crypto.randomUUID()}`,
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Could not redeem reward' });
      return;
    }
    setMsg({ type: 'ok', text: `Reward redeemed! Voucher code: ${j.voucherCode}` });
    await loadAll();
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5]">
        <Loader2 className="h-7 w-7 animate-spin text-[#0F766E]" />
      </div>
    );
  }

  const verified = Boolean(profile?.identity?.isVerifiedCustomer);

  return (
    <div className="min-h-screen bg-[#FAF8F5]">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F766E] text-white">
              <QrCode className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold text-zinc-900">My Account</h1>
                <StatusBadge tone={verified ? 'success' : 'warning'}>
                  {verified ? 'Verified Customer' : 'Unverified Email'}
                </StatusBadge>
              </div>
              <p className="text-xs text-zinc-500">
                {fullName || profile?.identity?.email}
              </p>
            </div>
          </div>
          <button
            onClick={logout}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
        <div className="mx-auto flex max-w-4xl gap-1.5 overflow-x-auto px-4 pb-3">
          {(
            [
              { id: 'orders', label: 'Orders', icon: Receipt },
              { id: 'bookings', label: 'Bookings', icon: Calendar },
              { id: 'rewards', label: 'Rewards Wallet', icon: Award },
              { id: 'profile', label: 'Profile & Preferences', icon: User },
              { id: 'security', label: 'Security & Privacy', icon: ShieldCheck },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold ${
                  tab === t.id ? 'bg-[#0F766E] text-white' : 'text-zinc-600 hover:bg-zinc-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {t.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6">
        {msg && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
              msg.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {msg.type === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
            <span>{msg.text}</span>
          </div>
        )}

        {tab === 'orders' && (
          orders.length === 0 ? (
            <div className="rounded-2xl border border-zinc-200 bg-white p-10 text-center">
              <Receipt className="mx-auto h-10 w-10 text-zinc-300" />
              <h2 className="mt-3 text-base font-bold text-zinc-900">No orders yet</h2>
              <p className="mt-1 text-sm text-zinc-500">
                Scan a restaurant QR code to place an order while signed in, and it will appear here.
              </p>
              <Link
                href="/r/kfc"
                className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0F766E] px-5 text-sm font-semibold text-white"
              >
                Browse Menu <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {orders.map((ord) => (
                <div
                  key={ord.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-base font-bold text-zinc-900">#{ord.token_number}</span>
                      <StatusBadge tone={orderStatusTone(ord.status)}>{ord.status}</StatusBadge>
                      <StatusBadge tone={ord.payment_status === 'paid' ? 'success' : 'warning'}>
                        {ord.payment_status}
                      </StatusBadge>
                    </div>
                    <p className="mt-1 text-sm font-medium text-zinc-700">{ord.restaurant_name}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-400">
                      <Clock className="h-3.5 w-3.5" />
                      {new Date(ord.created_at).toLocaleString()}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-lg font-bold text-zinc-900">{fmt(ord.total_poisha)}</p>
                    <Link
                      href={`/r/${ord.restaurant_slug}`}
                      className="mt-1 inline-block text-xs font-semibold text-[#0F766E] hover:underline"
                    >
                      Order again
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'bookings' && (
          bookings.length === 0 ? (
            <div className="rounded-2xl border border-zinc-200 bg-white p-10 text-center">
              <Calendar className="mx-auto h-10 w-10 text-zinc-300" />
              <h2 className="mt-3 text-base font-bold text-zinc-900">No seat bookings yet</h2>
              <p className="mt-1 text-sm text-zinc-500">
                Your confirmed table reservations across QRDine restaurants will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {bookings.map((bk) => (
                <div
                  key={bk.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-zinc-900">
                        BK-{bk.id.slice(0, 8).toUpperCase()}
                      </span>
                      <StatusBadge tone={bk.status === 'confirmed' ? 'success' : 'info'}>
                        {bk.status}
                      </StatusBadge>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-zinc-800">{bk.restaurant_name}</p>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {new Date(bk.reserved_for).toLocaleString()} · {bk.party_size} guests
                      {bk.table_number ? ` · Table ${bk.table_number}` : ''}
                    </p>
                  </div>
                  <Link
                    href={`/r/${bk.restaurant_slug}`}
                    className="text-xs font-semibold text-[#0F766E] hover:underline"
                  >
                    View Restaurant
                  </Link>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'rewards' && (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2">
              {(wallet?.accounts ?? []).length === 0 ? (
                <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center sm:col-span-2">
                  <Award className="mx-auto h-10 w-10 text-zinc-300" />
                  <h2 className="mt-2 text-base font-bold text-zinc-900">No loyalty points yet</h2>
                  <p className="mt-1 text-xs text-zinc-500">
                    Place a paid order at a participating QRDine restaurant while signed in to earn points.
                  </p>
                </div>
              ) : (
                (wallet?.accounts ?? []).map((acc) => (
                  <div key={acc.id} className="rounded-2xl border border-zinc-200 bg-white p-5">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-zinc-900">{acc.restaurant_name}</span>
                      <StatusBadge tone={acc.tier === 'gold' ? 'warning' : acc.tier === 'silver' ? 'info' : 'neutral'}>
                        {acc.tier}
                      </StatusBadge>
                    </div>
                    <div className="mt-2 font-mono text-2xl font-bold text-[#0F766E]">
                      {acc.points_balance} <span className="text-xs font-normal text-zinc-500">pts</span>
                    </div>
                    <div className="text-[11px] text-zinc-500">Lifetime earned: {acc.lifetime_points} pts</div>
                  </div>
                ))
              )}
            </div>

            {(wallet?.rewards ?? []).length > 0 && (
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-zinc-900">
                  <Gift className="h-4 w-4 text-[#0F766E]" /> Available Rewards
                </h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  {wallet!.rewards.map((rw) => (
                    <div key={rw.id} className="flex items-center justify-between rounded-xl border border-zinc-200 p-3 text-xs">
                      <div>
                        <div className="font-bold text-zinc-900">{rw.name}</div>
                        <div className="text-[11px] text-zinc-500">
                          {rw.restaurant_name} · {rw.points_required} pts
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => redeemReward(rw.restaurant_id, rw.id)}
                        className="rounded-lg bg-[#0F766E] px-3 py-1.5 text-[11px] font-semibold text-white"
                      >
                        Redeem
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(wallet?.redemptions ?? []).length > 0 && (
              <div className="rounded-2xl border border-zinc-200 bg-white p-5">
                <h3 className="mb-3 text-sm font-semibold text-zinc-900">My Reward Vouchers</h3>
                <div className="space-y-2 text-xs">
                  {wallet!.redemptions.map((rd) => (
                    <div key={rd.id} className="flex items-center justify-between rounded-xl border border-zinc-200 px-3 py-2">
                      <div>
                        <span className="font-bold text-zinc-900">{rd.reward_name}</span>{' '}
                        <span className="text-zinc-500">({rd.restaurant_name})</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-zinc-100 px-2 py-0.5 font-mono font-bold text-zinc-900">{rd.voucher_code}</span>
                        <StatusBadge tone={rd.status === 'active' ? 'success' : 'neutral'}>{rd.status}</StatusBadge>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'profile' && (
          <div className="grid gap-6 lg:grid-cols-2">
            <form onSubmit={saveGlobalProfile} className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <User className="h-4 w-4 text-[#0F766E]" /> Global Customer Profile
              </h2>
              <div>
                <label className="text-xs font-medium text-zinc-700">Full Name</label>
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-medium text-zinc-700">Phone</label>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-zinc-700">WhatsApp</label>
                  <input
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-zinc-700">Default City</label>
                <input
                  value={defaultCity}
                  onChange={(e) => setDefaultCity(e.target.value)}
                  placeholder="Dhaka"
                  className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-zinc-700">Dietary Notes</label>
                <textarea
                  rows={2}
                  value={dietaryNotes}
                  onChange={(e) => setDietaryNotes(e.target.value)}
                  placeholder="Halal only, no peanuts..."
                  className="mt-1 w-full rounded-xl border border-zinc-300 p-3 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="min-h-[38px] rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white"
              >
                {savingProfile ? 'Saving...' : 'Save Global Profile'}
              </button>
            </form>

            <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <Mail className="h-4 w-4 text-[#0F766E]" /> Restaurant Profiles &amp; Email Consent
              </h2>
              {!profile?.tenantProfiles.length ? (
                <p className="py-6 text-center text-xs text-zinc-400">
                  Place an order or booking at a restaurant while signed in to manage restaurant-specific preferences.
                </p>
              ) : (
                profile.tenantProfiles.map((tp) => (
                  <div key={tp.customer_id} className="space-y-2 rounded-xl border border-zinc-200 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-zinc-900">{tp.restaurant_name}</span>
                      <span className="text-[11px] text-zinc-500">
                        {tp.total_orders} orders · {fmt(tp.total_spent_poisha)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-zinc-600">Promotional marketing emails</span>
                      <button
                        type="button"
                        onClick={() => toggleTenantMarketing(tp.restaurant_id, !tp.marketing_opt_in)}
                        className={`rounded-lg px-3 py-1 text-[11px] font-semibold ${
                          tp.marketing_opt_in
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'border border-zinc-300 text-zinc-700'
                        }`}
                      >
                        {tp.marketing_opt_in ? 'Opted In (Click to Opt Out)' : 'Opted Out (Click to Opt In)'}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'security' && (
          <div className="grid gap-6 lg:grid-cols-2">
            <form onSubmit={changePassword} className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <Lock className="h-4 w-4 text-[#0F766E]" /> Change Password
              </h2>
              <input
                required
                type="password"
                placeholder="Current password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
              />
              <input
                required
                type="password"
                placeholder="New password (min 8 chars, letter + number)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
              />
              <button type="submit" className="min-h-[38px] rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white">
                Update Password
              </button>
            </form>

            <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-900">Active Sessions ({profile?.sessions.length ?? 0})</h2>
                <button
                  type="button"
                  onClick={revokeOtherSessions}
                  className="rounded-lg border border-zinc-300 px-2.5 py-1 text-[11px] font-semibold text-zinc-700"
                >
                  Revoke Others
                </button>
              </div>
              <div className="space-y-2 text-xs">
                {(profile?.sessions ?? []).map((s) => (
                  <div key={s.id} className="flex items-center justify-between rounded-lg border border-zinc-100 bg-zinc-50 px-3 py-2">
                    <div>
                      <div className="font-medium text-zinc-800">{s.ipAddress || 'Unknown IP'}</div>
                      <div className="max-w-[240px] truncate text-[11px] text-zinc-500">{s.userAgent || 'Browser'}</div>
                    </div>
                    {s.isCurrent && <StatusBadge tone="success">Current</StatusBadge>}
                  </div>
                ))}
              </div>

              <form onSubmit={deactivateAccount} className="border-t border-zinc-200 pt-4">
                <h3 className="text-xs font-semibold text-red-700">Deactivate Account</h3>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  Type <strong>DEACTIVATE</strong> to disable your account and revoke all active sessions.
                </p>
                <div className="mt-2 flex gap-2">
                  <input
                    value={deactivateText}
                    onChange={(e) => setDeactivateText(e.target.value)}
                    placeholder="DEACTIVATE"
                    className="h-9 flex-1 rounded-lg border border-red-200 px-3 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={deactivateText !== 'DEACTIVATE'}
                    className="h-9 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    Deactivate
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
