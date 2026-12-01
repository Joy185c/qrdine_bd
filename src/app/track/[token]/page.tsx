'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  CheckCircle2, Clock, ChefHat, Package, AlertCircle, Loader2,
  RefreshCw, Bell, MessageSquare, X, Star, Send, ArrowLeft,
} from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';

interface OrderRecord {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_slug: string;
  token_number: string;
  order_source: string;
  status: string;
  payment_status: string;
  payment_method: string;
  subtotal_poisha: number | string;
  discount_poisha: number | string;
  tax_poisha: number | string;
  service_charge_poisha: number | string;
  total_poisha: number | string;
  estimated_prep_minutes: number;
  estimated_ready_at: string | null;
  created_at: string;
  cancellation_reason: string | null;
  table_number: string | null;
  table_name: string | null;
}

interface OrderItemRecord {
  id: string;
  item_name_snapshot: string;
  variant_name_snapshot: string | null;
  unit_price_poisha: number | string;
  quantity: number;
  modifiers_total_poisha: number | string;
  line_total_poisha: number | string;
  item_status: string;
  special_instructions: string | null;
}

interface PingRecord {
  id: string;
  status: string;
  reason: string;
  created_at: string;
}

interface NotificationRecord {
  id: string;
  event_type: string;
  title: string;
  body: string;
  created_at: string;
}

function fmt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

const STEPS = [
  { key: 'submitted', label: 'Placed', icon: CheckCircle2 },
  { key: 'accepted', label: 'Accepted', icon: CheckCircle2 },
  { key: 'preparing', label: 'Preparing', icon: ChefHat },
  { key: 'ready', label: 'Ready', icon: Package },
  { key: 'collected', label: 'Collected', icon: CheckCircle2 },
];

const STATUS_INDEX: Record<string, number> = {
  submitted: 0,
  awaiting_verification: 0,
  accepted: 1,
  preparing: 2,
  delayed: 2,
  ready: 3,
  collected: 4,
  completed: 4,
};

function FeedbackCard({
  restaurantId,
  orderAccessToken,
  onClose,
}: {
  restaurantId: string;
  orderAccessToken: string;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<'feedback' | 'complaint'>('feedback');
  const [foodRating, setFoodRating] = useState(5);
  const [category, setCategory] = useState('other');
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (comment.trim().length < 3) {
      setErr('Please write a short comment.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/public/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          restaurantId,
          orderAccessToken,
          foodRating: mode === 'feedback' ? foodRating : undefined,
          category,
          comment: comment.trim(),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setErr(d.error || 'Could not submit feedback');
        setLoading(false);
        return;
      }
      setSubmitted(true);
    } catch {
      setErr('Network error');
    } finally {
      setLoading(false);
    }
  }

  if (submitted) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center">
        <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600" />
        <p className="mt-2 text-sm font-semibold text-emerald-900">Thank you for sharing your feedback.</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-zinc-900">Feedback or Issue</h3>
        <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-700">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        {(['feedback', 'complaint'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`min-h-[38px] rounded-xl border text-xs font-semibold capitalize ${
              mode === m
                ? 'border-[#C2410C] bg-orange-50 text-orange-900'
                : 'border-zinc-200 text-zinc-600'
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      {mode === 'feedback' && (
        <div className="mt-4 flex items-center gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" onClick={() => setFoodRating(n)}>
              <Star className={`h-6 w-6 ${n <= foodRating ? 'fill-amber-400 text-amber-400' : 'text-zinc-200'}`} />
            </button>
          ))}
        </div>
      )}

      <select
        value={category}
        onChange={(e) => setCategory(e.target.value)}
        className="mt-3 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs text-zinc-800"
      >
        <option value="other">General</option>
        <option value="food_quality">Food Quality</option>
        <option value="delay">Preparation Delay</option>
        <option value="missing_item">Missing / Wrong Item</option>
        <option value="payment">Payment</option>
        <option value="staff_service">Staff Service</option>
      </select>

      <textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        rows={3}
        placeholder="Tell the restaurant team..."
        className="mt-3 w-full resize-none rounded-xl border border-zinc-300 p-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#C2410C] focus:outline-none"
      />

      {err && <p className="mt-2 text-xs text-rose-600">{err}</p>}

      <button
        type="submit"
        disabled={loading}
        className="mt-3 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#C2410C] text-sm font-semibold text-white hover:bg-[#9A3412] disabled:opacity-50"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        Submit
      </button>
    </form>
  );
}

export default function TrackOrderPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token;

  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [items, setItems] = useState<OrderItemRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [pings, setPings] = useState<PingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');
  const [pingLoading, setPingLoading] = useState(false);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);

  const fetchOrder = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`/api/public/orders/${encodeURIComponent(token)}`);
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || 'Order not found');
        return;
      }
      setOrder(d.order);
      setItems(d.items || []);
      setNotifications(d.notifications || []);
      setPings(d.pings || []);
    } catch {
      setError('Failed to fetch order details');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const initId = setTimeout(() => {
      void fetchOrder();
    }, 0);

    const es = new EventSource(`/api/realtime/order?token=${encodeURIComponent(token)}`);
    es.addEventListener('connected', () => setLiveConnected(true));
    es.addEventListener('order_event', () => {
      fetchOrder();
    });
    es.onerror = () => {
      setLiveConnected(false);
    };

    const poll = setInterval(fetchOrder, 15000);
    return () => {
      clearTimeout(initId);
      clearInterval(poll);
      es.close();
    };
  }, [token, fetchOrder]);

  async function handlePing() {
    if (!token) return;
    setActionMsg('');
    setActionErr('');
    setPingLoading(true);
    try {
      const res = await fetch(`/api/public/orders/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ping' }),
      });
      const d = await res.json();
      if (!res.ok) {
        setActionErr(d.error || 'Could not ping kitchen');
      } else {
        setActionMsg('Kitchen notified for an update.');
        fetchOrder();
      }
    } finally {
      setPingLoading(false);
    }
  }

  async function handleCancel() {
    if (!token || !confirm('Cancel this order?')) return;
    setActionMsg('');
    setActionErr('');
    setCancelLoading(true);
    try {
      const res = await fetch(`/api/public/orders/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      });
      const d = await res.json();
      if (!res.ok) {
        setActionErr(d.error || 'Cannot cancel order');
      } else {
        setActionMsg('Order cancelled.');
        fetchOrder();
      }
    } finally {
      setCancelLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5]">
        <Loader2 className="h-8 w-8 animate-spin text-[#C2410C]" />
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] px-4">
        <div className="max-w-sm rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-sm">
          <AlertCircle className="mx-auto h-10 w-10 text-rose-600" />
          <h1 className="mt-3 text-lg font-bold text-zinc-900">Tracking Link Invalid</h1>
          <p className="mt-1 text-sm text-zinc-600">{error || 'Order not found'}</p>
          <Link
            href="/"
            className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-zinc-900 px-5 text-sm font-semibold text-white"
          >
            Go Home
          </Link>
        </div>
      </div>
    );
  }

  const isTerminal = ['collected', 'completed', 'cancelled', 'rejected'].includes(order.status);
  const isCancelled = ['cancelled', 'rejected'].includes(order.status);
  const canCancel = ['submitted', 'awaiting_verification'].includes(order.status);
  const currentIdx = STATUS_INDEX[order.status] ?? 0;

  return (
    <div className="min-h-screen bg-[#FAF8F5] pb-12 text-zinc-900">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <Link
              href={`/r/${order.restaurant_slug}`}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 text-zinc-600 hover:bg-zinc-50"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <p className="text-xs text-zinc-500">{order.restaurant_name}</p>
              <h1 className="text-base font-bold text-zinc-900">Live Order Token</h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {liveConnected ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Live
              </span>
            ) : (
              <button
                onClick={fetchOrder}
                aria-label="Refresh order"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 text-zinc-600 hover:bg-zinc-50"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-xl space-y-4 px-4 pt-6">
        <div
          className={`rounded-2xl p-6 text-center shadow-sm ${
            order.status === 'ready'
              ? 'bg-emerald-700 text-white'
              : isCancelled
                ? 'border border-rose-200 bg-rose-50 text-rose-900'
                : 'bg-[#C2410C] text-white'
          }`}
        >
          <p className="text-xs font-semibold uppercase tracking-widest opacity-80">Token Number</p>
          <p className="mt-1 font-mono text-5xl font-bold tracking-tight">#{order.token_number}</p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <StatusBadge tone={orderStatusTone(order.status)}>{order.status.replace('_', ' ')}</StatusBadge>
            {order.table_number && (
              <span className="rounded-full bg-black/15 px-3 py-0.5 text-xs font-medium">
                Table {order.table_number}
              </span>
            )}
          </div>
          {order.status === 'ready' && (
            <p className="mt-3 text-sm font-semibold">Your order is ready for pickup / serving.</p>
          )}
          {order.cancellation_reason && isCancelled && (
            <p className="mt-2 text-xs text-rose-700">Reason: {order.cancellation_reason}</p>
          )}
        </div>

        {!isTerminal && order.estimated_prep_minutes > 0 && (
          <div className="flex items-center justify-between rounded-2xl border border-zinc-200 bg-white px-5 py-4">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-700">
              <Clock className="h-4 w-4 text-[#C2410C]" />
              Estimated Prep Time
            </div>
            <div className="text-right">
              <span className="font-mono text-base font-bold text-zinc-900">
                ~{order.estimated_prep_minutes} min
              </span>
              {order.estimated_ready_at && (
                <p className="text-xs text-zinc-500">
                  Ready around {new Date(order.estimated_ready_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </p>
              )}
            </div>
          </div>
        )}

        {!isCancelled && (
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex items-center">
              {STEPS.map((st, idx) => {
                const done = idx <= currentIdx;
                const Icon = st.icon;
                return (
                  <React.Fragment key={st.key}>
                    <div className="flex flex-col items-center">
                      <div
                        className={`flex h-8 w-8 items-center justify-center rounded-full ${
                          done ? 'bg-[#C2410C] text-white' : 'bg-zinc-100 text-zinc-400'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <span className={`mt-1.5 text-[11px] font-medium ${done ? 'text-zinc-900' : 'text-zinc-400'}`}>
                        {st.label}
                      </span>
                    </div>
                    {idx < STEPS.length - 1 && (
                      <div className={`mx-1 mb-5 h-0.5 flex-1 ${idx < currentIdx ? 'bg-[#C2410C]' : 'bg-zinc-200'}`} />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h2 className="text-sm font-bold text-zinc-900">Items & Receipt</h2>
          <div className="mt-3 space-y-2.5">
            {items.map((it) => (
              <div key={it.id} className="flex items-start justify-between gap-2 text-sm">
                <div>
                  <span className="font-medium text-zinc-900">
                    {it.quantity}x {it.item_name_snapshot}
                  </span>
                  {it.variant_name_snapshot && <span className="text-zinc-500"> ({it.variant_name_snapshot})</span>}
                  {it.special_instructions && (
                    <p className="text-xs text-zinc-500">Note: {it.special_instructions}</p>
                  )}
                </div>
                <span className="shrink-0 font-mono font-medium text-zinc-900">{fmt(it.line_total_poisha)}</span>
              </div>
            ))}
          </div>

          <div className="mt-4 space-y-1.5 border-t border-zinc-100 pt-3 text-xs text-zinc-600">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="font-mono">{fmt(order.subtotal_poisha)}</span>
            </div>
            {Number(order.discount_poisha) > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Discount</span>
                <span className="font-mono">-{fmt(order.discount_poisha)}</span>
              </div>
            )}
            {Number(order.tax_poisha) > 0 && (
              <div className="flex justify-between">
                <span>VAT / Tax</span>
                <span className="font-mono">{fmt(order.tax_poisha)}</span>
              </div>
            )}
            {Number(order.service_charge_poisha) > 0 && (
              <div className="flex justify-between">
                <span>Service Charge</span>
                <span className="font-mono">{fmt(order.service_charge_poisha)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-zinc-100 pt-2 text-sm font-bold text-zinc-900">
              <span>Total</span>
              <span className="font-mono">{fmt(order.total_poisha)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-2xl border border-zinc-200 bg-white px-5 py-4">
          <div>
            <p className="text-xs text-zinc-500">Payment Method</p>
            <p className="text-sm font-semibold capitalize text-zinc-900">{order.payment_method.replace('_', ' ')}</p>
          </div>
          <StatusBadge tone={orderStatusTone(order.payment_status)}>{order.payment_status}</StatusBadge>
        </div>

        {actionMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {actionMsg}
          </div>
        )}
        {actionErr && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {actionErr}
          </div>
        )}

        {!isTerminal && (
          <div className="flex gap-3">
            <button
              onClick={handlePing}
              disabled={pingLoading || pings.some((p) => p.status === 'active')}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
            >
              {pingLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bell className="h-4 w-4 text-[#C2410C]" />}
              {pings.some((p) => p.status === 'active') ? 'Ping Active' : 'Ping Kitchen'}
            </button>
            {canCancel && (
              <button
                onClick={handleCancel}
                disabled={cancelLoading}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white px-4 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                {cancelLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                Cancel Order
              </button>
            )}
          </div>
        )}

        {notifications.length > 0 && (
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Updates</h2>
            <div className="mt-3 space-y-2.5">
              {notifications.slice(0, 5).map((n) => (
                <div key={n.id} className="border-l-2 border-orange-300 pl-3 text-xs">
                  <p className="font-semibold text-zinc-900">{n.title}</p>
                  <p className="text-zinc-600">{n.body}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {['collected', 'completed'].includes(order.status) && !showFeedback && (
          <button
            onClick={() => setShowFeedback(true)}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white text-sm font-semibold text-zinc-800 hover:bg-zinc-50"
          >
            <MessageSquare className="h-4 w-4 text-[#C2410C]" />
            Rate Order or Report an Issue
          </button>
        )}
        {showFeedback && token && (
          <FeedbackCard
            restaurantId={order.restaurant_id}
            orderAccessToken={token}
            onClose={() => setShowFeedback(false)}
          />
        )}
      </main>
    </div>
  );
}
