'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ChefHat, Clock, Bell, CheckCircle2, AlertTriangle, Loader2,
  RefreshCw, LogOut, Store, Flame, ArrowRight,
} from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';

interface KdsItem {
  id: string;
  order_id: string;
  item_name_snapshot: string;
  variant_name_snapshot: string | null;
  quantity: number;
  station_code: string;
  item_status: 'pending' | 'preparing' | 'ready' | 'cancelled';
  special_instructions: string | null;
  modifiers: string[];
}

interface KdsOrder {
  id: string;
  token_number: string;
  order_source: string;
  status: string;
  payment_status: string;
  payment_method: string;
  priority: number;
  notes: string | null;
  estimated_prep_minutes: number;
  estimated_ready_at: string | null;
  created_at: string;
  table_number: string | null;
  table_name: string | null;
  has_active_ping: boolean;
  items: KdsItem[];
}

interface KdsStation {
  code: string;
  name: string;
}

interface ActivePing {
  id: string;
  order_id: string;
  reason: string;
  created_at: string;
  token_number: string;
}

export default function KdsPage() {
  const router = useRouter();
  const [stations, setStations] = useState<KdsStation[]>([]);
  const [selectedStation, setSelectedStation] = useState('');
  const [orders, setOrders] = useState<KdsOrder[]>([]);
  const [activePings, setActivePings] = useState<ActivePing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchQueue = useCallback(async () => {
    try {
      const qs = selectedStation ? `?station=${encodeURIComponent(selectedStation)}` : '';
      const res = await fetch(`/api/restaurant/kds${qs}`);
      if (res.status === 401) {
        router.replace('/login');
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to load kitchen queue');
        return;
      }
      setStations(data.stations || []);
      setOrders(data.orders || []);
      setActivePings(data.activePings || []);
      setError('');
    } catch {
      setError('Connection error loading KDS');
    } finally {
      setLoading(false);
    }
  }, [selectedStation, router]);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const initId = setTimeout(() => {
      void fetchQueue();
    }, 0);
    const es = new EventSource('/api/realtime/kds');
    es.addEventListener('connected', () => setConnected(true));
    es.addEventListener('kds_event', () => {
      void fetchQueue();
    });
    es.onerror = () => setConnected(false);

    const interval = setInterval(() => {
      void fetchQueue();
      setNowMs(Date.now());
    }, 10000);
    return () => {
      clearTimeout(initId);
      clearInterval(interval);
      es.close();
    };
  }, [fetchQueue]);

  async function updateItemStatus(orderId: string, orderItemId: string, itemStatus: 'pending' | 'preparing' | 'ready') {
    setBusyId(orderItemId);
    try {
      await fetch('/api/restaurant/kds', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, orderItemId, itemStatus }),
      });
      await fetchQueue();
    } finally {
      setBusyId(null);
    }
  }

  async function updateOrderStatus(
    orderId: string,
    nextOrderStatus: 'accepted' | 'preparing' | 'delayed' | 'ready' | 'collected'
  ) {
    setBusyId(orderId);
    try {
      await fetch('/api/restaurant/kds', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, nextOrderStatus }),
      });
      await fetchQueue();
    } finally {
      setBusyId(null);
    }
  }

  async function acknowledgePing(orderId: string) {
    setBusyId(`ping-${orderId}`);
    try {
      await fetch(`/api/restaurant/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ack_ping' }),
      });
      await fetchQueue();
    } finally {
      setBusyId(null);
    }
  }

  async function adjustEta(orderId: string, minutes: number) {
    setBusyId(orderId);
    try {
      await fetch(`/api/restaurant/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'adjust_eta', etaMinutes: minutes }),
      });
      await fetchQueue();
    } finally {
      setBusyId(null);
    }
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-white">
        <Loader2 className="h-8 w-8 animate-spin text-orange-500" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-900/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#C2410C] text-white">
              <ChefHat className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">Kitchen Display System</h1>
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <span className={`inline-block h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                <span>{connected ? 'Realtime SSE Connected' : 'Polling Fallback'}</span>
                <span>·</span>
                <span>{orders.length} active ticket(s)</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setSelectedStation('')}
              className={`min-h-[36px] rounded-xl px-3 text-xs font-semibold transition ${
                selectedStation === '' ? 'bg-[#C2410C] text-white' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
              }`}
            >
              All Stations
            </button>
            {stations.map((st) => (
              <button
                key={st.code}
                onClick={() => setSelectedStation(st.code)}
                className={`min-h-[36px] rounded-xl px-3 text-xs font-semibold transition ${
                  selectedStation === st.code
                    ? 'bg-[#C2410C] text-white'
                    : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                }`}
              >
                {st.name}
              </button>
            ))}

            <button
              onClick={fetchQueue}
              aria-label="Refresh queue"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <Link
              href="/admin"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
            >
              <Store className="h-3.5 w-3.5" />
              Admin
            </Link>
            <button
              onClick={logout}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs font-medium text-zinc-300 hover:bg-zinc-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {error && (
          <div className="mb-4 rounded-xl border border-rose-800 bg-rose-950/60 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        {/* Active Customer Pings */}
        {activePings.length > 0 && (
          <div className="mb-6 rounded-2xl border border-amber-700/60 bg-amber-950/40 p-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
              <Bell className="h-4 w-4" />
              Active Customer Pings ({activePings.length})
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {activePings.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-amber-800/50 bg-zinc-900 px-3.5 py-2.5"
                >
                  <div>
                    <p className="font-mono text-sm font-bold text-amber-300">#{p.token_number}</p>
                    <p className="text-xs text-zinc-300">{p.reason}</p>
                  </div>
                  <button
                    onClick={() => acknowledgePing(p.order_id)}
                    disabled={busyId === `ping-${p.order_id}`}
                    className="min-h-[34px] shrink-0 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
                  >
                    Acknowledge
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {orders.length === 0 ? (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-12 text-center">
            <ChefHat className="mx-auto h-10 w-10 text-zinc-600" />
            <p className="mt-3 text-base font-semibold text-zinc-300">Kitchen queue is clear</p>
            <p className="mt-1 text-xs text-zinc-500">New table QR and POS orders appear here automatically.</p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {orders.map((ord) => {
              const ageMin = Math.max(0, Math.floor((nowMs - new Date(ord.created_at).getTime()) / 60000));
              const isHighPriority = ord.priority > 0 || ord.has_active_ping;

              return (
                <div
                  key={ord.id}
                  className={`flex flex-col justify-between rounded-2xl border bg-zinc-900 p-4 ${
                    isHighPriority ? 'border-amber-500' : 'border-zinc-800'
                  }`}
                >
                  <div>
                    {/* Ticket Header */}
                    <div className="flex items-start justify-between gap-2 border-b border-zinc-800 pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-2xl font-bold text-white">#{ord.token_number}</span>
                          {ord.priority > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-900/70 px-2 py-0.5 text-[11px] font-semibold text-rose-200">
                              <Flame className="h-3 w-3" /> Rush
                            </span>
                          )}
                          {ord.has_active_ping && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-900/70 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                              <Bell className="h-3 w-3" /> Ping
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-zinc-400">
                          {ord.table_number ? `Table ${ord.table_number}` : ord.order_source.replace('_', ' ')} ·{' '}
                          <span className="font-mono">{ageMin}m ago</span>
                        </p>
                      </div>
                      <StatusBadge tone={orderStatusTone(ord.status)}>{ord.status}</StatusBadge>
                    </div>

                    {ord.notes && (
                      <div className="mt-3 rounded-xl border border-amber-800/50 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
                        Note: {ord.notes}
                      </div>
                    )}

                    {/* Items */}
                    <div className="mt-3 space-y-2">
                      {ord.items.map((it) => (
                        <div
                          key={it.id}
                          className="flex items-start justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-zinc-100">
                              <span className="font-mono text-orange-400">{it.quantity}x</span> {it.item_name_snapshot}
                            </p>
                            {it.variant_name_snapshot && (
                              <p className="text-xs text-zinc-400">{it.variant_name_snapshot}</p>
                            )}
                            {it.modifiers?.length > 0 && (
                              <p className="text-xs text-zinc-500">+ {it.modifiers.join(', ')}</p>
                            )}
                            {it.special_instructions && (
                              <p className="mt-0.5 text-xs text-amber-300">Note: {it.special_instructions}</p>
                            )}
                          </div>
                          <button
                            onClick={() =>
                              updateItemStatus(
                                ord.id,
                                it.id,
                                it.item_status === 'ready' ? 'preparing' : 'ready'
                              )
                            }
                            disabled={busyId === it.id}
                            className={`min-h-[32px] shrink-0 rounded-lg px-2.5 text-xs font-semibold transition ${
                              it.item_status === 'ready'
                                ? 'bg-emerald-700 text-white'
                                : 'border border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                            }`}
                          >
                            {it.item_status === 'ready' ? 'Done' : 'Mark Ready'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Ticket Controls */}
                  <div className="mt-4 space-y-2 border-t border-zinc-800 pt-3">
                    <div className="flex items-center justify-between text-xs text-zinc-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        ETA {ord.estimated_prep_minutes}m
                      </span>
                      <div className="flex gap-1.5">
                        {[15, 25].map((m) => (
                          <button
                            key={m}
                            onClick={() => adjustEta(ord.id, m)}
                            disabled={busyId === ord.id}
                            className="rounded-lg border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                          >
                            Set {m}m
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {['submitted', 'awaiting_verification'].includes(ord.status) && (
                        <button
                          onClick={() => updateOrderStatus(ord.id, 'accepted')}
                          disabled={busyId === ord.id}
                          className="col-span-2 flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-sky-600 text-xs font-semibold text-white hover:bg-sky-500"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Accept Ticket
                        </button>
                      )}
                      {ord.status === 'accepted' && (
                        <button
                          onClick={() => updateOrderStatus(ord.id, 'preparing')}
                          disabled={busyId === ord.id}
                          className="col-span-2 flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#C2410C] text-xs font-semibold text-white hover:bg-[#9A3412]"
                        >
                          <ChefHat className="h-4 w-4" />
                          Start Preparing
                        </button>
                      )}
                      {['preparing', 'delayed'].includes(ord.status) && (
                        <>
                          <button
                            onClick={() => updateOrderStatus(ord.id, 'delayed')}
                            disabled={busyId === ord.id || ord.status === 'delayed'}
                            className="flex min-h-[42px] items-center justify-center gap-1 rounded-xl border border-amber-700 bg-amber-950/50 text-xs font-semibold text-amber-200 hover:bg-amber-900/50 disabled:opacity-50"
                          >
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Delay
                          </button>
                          <button
                            onClick={() => updateOrderStatus(ord.id, 'ready')}
                            disabled={busyId === ord.id}
                            className="flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Mark Ready
                          </button>
                        </>
                      )}
                      {ord.status === 'ready' && (
                        <button
                          onClick={() => updateOrderStatus(ord.id, 'collected')}
                          disabled={busyId === ord.id}
                          className="col-span-2 flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-zinc-100 text-xs font-semibold text-zinc-900 hover:bg-white"
                        >
                          <ArrowRight className="h-4 w-4" />
                          Mark Collected
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
