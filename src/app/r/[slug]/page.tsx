'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import {
  ShoppingCart, X, Plus, Minus, Loader2, AlertCircle, Bell, Receipt,
  UtensilsCrossed, Clock, Flame, Check, ArrowRight, Droplets, Tag,
  History, ShieldCheck,
} from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';

interface Variant {
  id: string;
  name: string;
  price_delta_poisha: number;
  is_default: boolean;
}

interface Addon {
  id: string;
  name: string;
  price_poisha: number;
  max_quantity: number;
}

interface MenuItem {
  id: string;
  category_id: string;
  name: string;
  slug: string;
  description: string | null;
  price_poisha: number;
  image_url: string | null;
  availability_status: string;
  preparation_minutes: number;
  station_code: string;
  tags: string[];
  allergens: string[];
  dietary_labels: string[];
  spicy_level: number;
  variants: Variant[];
  addons: Addon[];
}

interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sort_order: number;
}

interface RestaurantSettings {
  theme_preset: string;
  accent_color: string;
  background_color: string;
  text_color: string;
  menu_layout: string;
  tax_rate_bps: number;
  tax_inclusive: boolean;
  service_charge_bps: number;
  allow_cash_payment: boolean;
  allow_online_payment: boolean;
  allow_pay_after_meal: boolean;
  default_prep_minutes: number;
}

interface RestaurantInfo {
  id: string;
  slug: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  onboarding_status: string;
  operational_status: string;
  pause_reason: string | null;
  busy_extra_prep_minutes: number;
  orderingEnabled: boolean;
}

interface ActiveCoupon {
  code: string;
  title: string;
  discount_type: string;
  discount_value: number;
  min_order_poisha: number;
}

interface CartItem {
  key: string;
  item: MenuItem;
  variant?: Variant;
  addons: Addon[];
  quantity: number;
  note?: string;
}

function fmt(poisha: number) {
  return '৳' + (poisha / 100).toLocaleString('en-BD', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function makeCartKey(itemId: string, variantId?: string, addonIds?: string[]) {
  return [itemId, variantId ?? '', ...(addonIds ?? []).slice().sort()].join('|');
}

function getUnitPrice(item: MenuItem, variant?: Variant, addons: Addon[] = []) {
  return item.price_poisha + (variant?.price_delta_poisha ?? 0) + addons.reduce((s, a) => s + a.price_poisha, 0);
}

function calcCartSubtotal(cart: CartItem[]) {
  return cart.reduce((sum, ci) => sum + getUnitPrice(ci.item, ci.variant, ci.addons) * ci.quantity, 0);
}

function ItemDetailModal({
  item,
  orderingEnabled,
  onClose,
  onAdd,
}: {
  item: MenuItem;
  orderingEnabled: boolean;
  onClose: () => void;
  onAdd: (item: MenuItem, variant?: Variant, addons?: Addon[], note?: string) => void;
}) {
  const defaultVariant = item.variants.find((v) => v.is_default) ?? item.variants[0];
  const [selectedVariant, setSelectedVariant] = useState<Variant | undefined>(defaultVariant);
  const [selectedAddons, setSelectedAddons] = useState<Addon[]>([]);
  const [note, setNote] = useState('');

  const unitPrice = getUnitPrice(item, selectedVariant, selectedAddons);
  const isSoldOut = item.availability_status === 'sold_out' || item.availability_status === 'temporarily_unavailable';

  function toggleAddon(addon: Addon) {
    setSelectedAddons((prev) =>
      prev.some((a) => a.id === addon.id) ? prev.filter((a) => a.id !== addon.id) : [...prev, addon]
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative max-h-[90vh] w-full overflow-y-auto rounded-t-2xl bg-white shadow-xl sm:max-w-lg sm:rounded-2xl">
        {item.image_url && (
          <div className="h-48 w-full overflow-hidden bg-zinc-100">
            <img src={item.image_url} alt={item.name} className="h-full w-full object-cover" />
          </div>
        )}
        <button
          onClick={onClose}
          aria-label="Close item dialog"
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full border border-zinc-200 bg-white/95 text-zinc-700 shadow-sm hover:bg-zinc-50"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-zinc-900">{item.name}</h2>
              {item.description && <p className="mt-1 text-sm text-zinc-600">{item.description}</p>}
            </div>
            <span className="shrink-0 font-mono text-lg font-bold text-zinc-900">{fmt(unitPrice)}</span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />~{item.preparation_minutes} min
            </span>
            {item.spicy_level > 0 && (
              <span className="inline-flex items-center gap-0.5 text-orange-700">
                <Flame className="h-3.5 w-3.5" />
                Spice {item.spicy_level}/3
              </span>
            )}
            {item.dietary_labels?.map((lbl) => (
              <span key={lbl} className="rounded-md bg-zinc-100 px-2 py-0.5 font-medium text-zinc-700">
                {lbl}
              </span>
            ))}
          </div>

          {item.variants.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Portion / Size</p>
              <div className="grid grid-cols-2 gap-2">
                {item.variants.map((v) => {
                  const selected = selectedVariant?.id === v.id;
                  return (
                    <button
                      key={v.id}
                      onClick={() => setSelectedVariant(v)}
                      className={`flex min-h-[44px] items-center justify-between rounded-xl border px-3 py-2 text-sm transition ${
                        selected
                          ? 'border-[#C2410C] bg-orange-50 font-semibold text-orange-900'
                          : 'border-zinc-200 text-zinc-700 hover:border-zinc-300'
                      }`}
                    >
                      <span>{v.name}</span>
                      <span className="font-mono text-xs">{fmt(item.price_poisha + v.price_delta_poisha)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {item.addons.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Add-ons</p>
              <div className="space-y-2">
                {item.addons.map((a) => {
                  const selected = selectedAddons.some((x) => x.id === a.id);
                  return (
                    <button
                      key={a.id}
                      onClick={() => toggleAddon(a)}
                      className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3 py-2 text-sm transition ${
                        selected
                          ? 'border-[#C2410C] bg-orange-50 text-zinc-900'
                          : 'border-zinc-200 text-zinc-700 hover:border-zinc-300'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={`flex h-4 w-4 items-center justify-center rounded border ${
                            selected ? 'border-[#C2410C] bg-[#C2410C] text-white' : 'border-zinc-300'
                          }`}
                        >
                          {selected && <Check className="h-3 w-3" />}
                        </span>
                        {a.name}
                      </span>
                      <span className="font-mono text-xs text-zinc-600">+{fmt(a.price_poisha)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-4">
            <label className="mb-1 block text-xs font-medium text-zinc-600">Kitchen Note (optional)</label>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="Less spicy, no onions..."
              className="w-full resize-none rounded-xl border border-zinc-300 px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#C2410C] focus:outline-none"
            />
          </div>

          <button
            disabled={!orderingEnabled || isSoldOut}
            onClick={() => {
              onAdd(item, selectedVariant, selectedAddons, note);
              onClose();
            }}
            className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#C2410C] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#9A3412] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ShoppingCart className="h-4 w-4" />
            {isSoldOut ? 'Currently Sold Out' : `Add to Cart · ${fmt(unitPrice)}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function CheckoutModal({
  cart,
  restaurant,
  settings,
  tableId,
  tableNumber,
  activeCoupons,
  onClose,
  onPlaced,
}: {
  cart: CartItem[];
  restaurant: RestaurantInfo;
  settings: RestaurantSettings | null;
  tableId?: string;
  tableNumber?: string;
  activeCoupons: ActiveCoupon[];
  onClose: () => void;
  onPlaced: (orderAccessToken: string, gatewayUrl?: string) => void;
}) {
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const defaultMethod = settings?.allow_cash_payment !== false
    ? 'cash'
    : settings?.allow_online_payment
      ? 'online'
      : 'pay_after_meal';
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'online' | 'pay_after_meal'>(defaultMethod);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [idempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );
  const idempotencyRef = useRef(idempotencyKey);

  const subtotal = calcCartSubtotal(cart);

  async function submitOrder(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/public/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantId: restaurant.id,
          tableId: tableId || null,
          orderSource: tableId ? 'table_qr' : 'counter_qr',
          paymentMethod,
          customerName: customerName.trim() || undefined,
          customerPhone: customerPhone.trim() || undefined,
          notes: notes.trim() || undefined,
          couponCode: couponCode.trim() || undefined,
          idempotencyKey: idempotencyRef.current,
          items: cart.map((ci) => ({
            menuItemId: ci.item.id,
            variantId: ci.variant?.id ?? null,
            addonIds: ci.addons.map((a) => a.id),
            quantity: ci.quantity,
            specialInstructions: ci.note?.trim() || undefined,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not place order');
        setLoading(false);
        return;
      }
      onPlaced(data.order.orderAccessToken, data.gateway?.gatewayUrl);
    } catch {
      setError('Network error while placing order. Your cart is safe—please retry.');
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-6 shadow-xl sm:max-w-md sm:rounded-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-zinc-900">Review & Place Order</h2>
            <p className="text-xs text-zinc-500">
              {tableNumber ? `Table ${tableNumber}` : 'Counter / Takeaway'} · {restaurant.name}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close checkout"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-zinc-200 text-zinc-600 hover:bg-zinc-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 max-h-44 space-y-2 overflow-y-auto border-y border-zinc-100 py-3">
          {cart.map((ci) => (
            <div key={ci.key} className="flex items-start justify-between gap-2 text-sm">
              <div className="min-w-0">
                <span className="font-medium text-zinc-900">
                  {ci.quantity}x {ci.item.name}
                </span>
                {ci.variant && <span className="text-zinc-500"> ({ci.variant.name})</span>}
                {ci.addons.length > 0 && (
                  <p className="text-xs text-zinc-500">+ {ci.addons.map((a) => a.name).join(', ')}</p>
                )}
              </div>
              <span className="shrink-0 font-mono text-zinc-800">
                {fmt(getUnitPrice(ci.item, ci.variant, ci.addons) * ci.quantity)}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-3 flex items-center justify-between text-sm">
          <span className="text-zinc-600">Estimated Subtotal</span>
          <span className="font-mono font-bold text-zinc-900">{fmt(subtotal)}</span>
        </div>
        <p className="mt-0.5 text-xs text-zinc-500">Final tax, service charge, and coupon discount are calculated server-side.</p>

        {activeCoupons.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {activeCoupons.map((c) => (
              <button
                type="button"
                key={c.code}
                onClick={() => setCouponCode(c.code)}
                className="inline-flex items-center gap-1 rounded-lg border border-orange-200 bg-orange-50 px-2 py-1 text-xs font-medium text-orange-800 hover:bg-orange-100"
              >
                <Tag className="h-3 w-3" />
                {c.code}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={submitOrder} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              placeholder="Your name"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              className="h-11 rounded-xl border border-zinc-300 px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#C2410C] focus:outline-none"
            />
            <input
              type="tel"
              placeholder="Phone (017...)"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              className="h-11 rounded-xl border border-zinc-300 px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#C2410C] focus:outline-none"
            />
          </div>

          <input
            type="text"
            placeholder="Promo / coupon code (optional)"
            value={couponCode}
            onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
            className="h-11 w-full rounded-xl border border-zinc-300 px-3 font-mono text-sm uppercase text-zinc-900 placeholder:font-sans placeholder:normal-case placeholder:text-zinc-400 focus:border-[#C2410C] focus:outline-none"
          />

          <input
            type="text"
            placeholder="Order notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#C2410C] focus:outline-none"
          />

          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">Payment Method</p>
            <div className="grid grid-cols-2 gap-2">
              {settings?.allow_cash_payment !== false && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod('cash')}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-sm font-medium transition ${
                    paymentMethod === 'cash'
                      ? 'border-[#C2410C] bg-orange-50 text-orange-900'
                      : 'border-zinc-200 text-zinc-700 hover:border-zinc-300'
                  }`}
                >
                  Pay Cash at Counter
                </button>
              )}
              {settings?.allow_online_payment !== false && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod('online')}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-sm font-medium transition ${
                    paymentMethod === 'online'
                      ? 'border-[#C2410C] bg-orange-50 text-orange-900'
                      : 'border-zinc-200 text-zinc-700 hover:border-zinc-300'
                  }`}
                >
                  Online (SSLCommerz)
                </button>
              )}
              {settings?.allow_pay_after_meal && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod('pay_after_meal')}
                  className={`col-span-2 min-h-[44px] rounded-xl border px-3 py-2 text-sm font-medium transition ${
                    paymentMethod === 'pay_after_meal'
                      ? 'border-[#C2410C] bg-orange-50 text-orange-900'
                      : 'border-zinc-200 text-zinc-700 hover:border-zinc-300'
                  }`}
                >
                  Pay After Meal
                </button>
              )}
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#C2410C] py-3 text-sm font-semibold text-white transition hover:bg-[#9A3412] disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
            {loading ? 'Submitting order...' : 'Confirm & Place Order'}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function RestaurantMenuPage() {
  const params = useParams<{ slug: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const slug = params?.slug;
  const tableId = searchParams?.get('tableId') ?? undefined;
  const tableNumber = searchParams?.get('tableNumber') ?? undefined;

  const [restaurant, setRestaurant] = useState<RestaurantInfo | null>(null);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [activeCoupons, setActiveCoupons] = useState<ActiveCoupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [serviceFeedback, setServiceFeedback] = useState('');
  const [recentTokens, setRecentTokens] = useState<string[]>([]);
  const catRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!slug) return;
    const tokenTimer = setTimeout(() => {
      try {
        const saved = JSON.parse(localStorage.getItem(`qrdine_tokens_${slug}`) || '[]');
        if (Array.isArray(saved)) setRecentTokens(saved);
      } catch {
        // ignore
      }
    }, 0);

    fetch(`/api/public/restaurants/${encodeURIComponent(slug)}/menu`)
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) {
          setError(data.reason || data.error || 'Menu unavailable');
          return;
        }
        setRestaurant(data.restaurant);
        setSettings(data.settings);
        setCategories(data.categories || []);
        setItems(data.items || []);
        setActiveCoupons(data.activeCoupons || []);
        if (data.categories?.length > 0) setActiveCategory(data.categories[0].id);
      })
      .catch(() => setError('Failed to load restaurant menu'))
      .finally(() => setLoading(false));

    return () => clearTimeout(tokenTimer);
  }, [slug]);

  const addToCart = useCallback((item: MenuItem, variant?: Variant, addons: Addon[] = [], note?: string) => {
    const key = makeCartKey(item.id, variant?.id, addons.map((a) => a.id));
    setCart((prev) => {
      const existing = prev.find((ci) => ci.key === key);
      if (existing) {
        return prev.map((ci) => (ci.key === key ? { ...ci, quantity: ci.quantity + 1 } : ci));
      }
      return [...prev, { key, item, variant, addons, quantity: 1, note }];
    });
  }, []);

  const updateQty = useCallback((key: string, delta: number) => {
    setCart((prev) =>
      prev.map((ci) => (ci.key === key ? { ...ci, quantity: ci.quantity + delta } : ci)).filter((ci) => ci.quantity > 0)
    );
  }, []);

  function handleOrderPlaced(orderAccessToken: string, gatewayUrl?: string) {
    try {
      const next = [orderAccessToken, ...recentTokens.filter((t) => t !== orderAccessToken)].slice(0, 5);
      localStorage.setItem(`qrdine_tokens_${slug}`, JSON.stringify(next));
    } catch {
      // ignore
    }
    setCart([]);
    setCheckoutOpen(false);
    if (gatewayUrl) {
      window.location.href = gatewayUrl;
    } else {
      router.push(`/track/${encodeURIComponent(orderAccessToken)}`);
    }
  }

  async function sendServiceRequest(requestType: 'call_waiter' | 'water' | 'bill') {
    if (!restaurant?.id || !tableId) return;
    setServiceFeedback('');
    try {
      const res = await fetch('/api/public/service-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restaurantId: restaurant.id, tableId, requestType }),
      });
      if (res.ok) {
        const labels = { call_waiter: 'Waiter notified', water: 'Water requested', bill: 'Bill requested' };
        setServiceFeedback(labels[requestType]);
        setTimeout(() => setServiceFeedback(''), 3500);
      }
    } catch {
      // ignore
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5]">
        <Loader2 className="h-8 w-8 animate-spin text-[#C2410C]" />
      </div>
    );
  }

  if (error || !restaurant) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] px-4">
        <div className="max-w-sm rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-sm">
          <AlertCircle className="mx-auto h-10 w-10 text-rose-600" />
          <h1 className="mt-3 text-lg font-bold text-zinc-900">Menu Unavailable</h1>
          <p className="mt-1 text-sm text-zinc-600">{error || 'Restaurant not found'}</p>
          <Link
            href="/"
            className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-zinc-900 px-5 text-sm font-semibold text-white"
          >
            Back to Directory
          </Link>
        </div>
      </div>
    );
  }

  const totalQty = cart.reduce((s, ci) => s + ci.quantity, 0);
  const orderingEnabled = restaurant.orderingEnabled;

  return (
    <div className="min-h-screen bg-[#FAF8F5] pb-32 text-zinc-900">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto max-w-4xl px-4 py-4 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-zinc-900 sm:text-2xl">{restaurant.name}</h1>
                <StatusBadge tone={orderStatusTone(restaurant.operational_status)}>
                  {restaurant.operational_status}
                </StatusBadge>
              </div>
              <p className="mt-0.5 text-sm text-zinc-500">
                {[restaurant.address, restaurant.city].filter(Boolean).join(', ') || 'Bangladesh'}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {tableNumber && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-900">
                    <UtensilsCrossed className="h-3.5 w-3.5" />
                    Table {tableNumber}
                  </span>
                )}
                {recentTokens.length > 0 && (
                  <Link
                    href={`/track/${encodeURIComponent(recentTokens[0])}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
                  >
                    <History className="h-3.5 w-3.5" />
                    Track Latest Order
                  </Link>
                )}
              </div>
            </div>

            {tableId && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => sendServiceRequest('call_waiter')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <Bell className="h-3.5 w-3.5 text-[#C2410C]" />
                  Call Waiter
                </button>
                <button
                  onClick={() => sendServiceRequest('water')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <Droplets className="h-3.5 w-3.5 text-sky-600" />
                  Water
                </button>
                <button
                  onClick={() => sendServiceRequest('bill')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <Receipt className="h-3.5 w-3.5 text-zinc-700" />
                  Bill
                </button>
              </div>
            )}
          </div>

          {serviceFeedback && (
            <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
              {serviceFeedback} — Staff will be with you shortly.
            </div>
          )}

          {restaurant.operational_status === 'busy' && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
              <Clock className="h-4 w-4 shrink-0" />
              Kitchen is in busy mode (+{restaurant.busy_extra_prep_minutes} min estimated prep time).
            </div>
          )}

          {!orderingEnabled && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {restaurant.pause_reason || 'Ordering is temporarily paused. You can still browse the menu.'}
            </div>
          )}
        </div>
      </header>

      {categories.length > 0 && (
        <div className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-4xl gap-2 overflow-x-auto px-4 py-2.5 sm:px-6">
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => {
                  setActiveCategory(cat.id);
                  catRefs.current[cat.id]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className={`min-h-[36px] whitespace-nowrap rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  activeCategory === cat.id
                    ? 'bg-[#C2410C] text-white'
                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <main className="mx-auto max-w-4xl space-y-8 px-4 pt-6 sm:px-6">
        {categories.map((cat) => {
          const catItems = items.filter((i) => i.category_id === cat.id);
          if (catItems.length === 0) return null;
          return (
            <section
              key={cat.id}
              ref={(el) => {
                catRefs.current[cat.id] = el as HTMLDivElement | null;
              }}
              className="scroll-mt-16"
            >
              <h2 className="mb-3 text-base font-bold text-zinc-900">{cat.name}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {catItems.map((item) => {
                  const isSoldOut =
                    item.availability_status === 'sold_out' ||
                    item.availability_status === 'temporarily_unavailable';
                  const matchingInCart = cart.filter((ci) => ci.item.id === item.id);
                  const qtyInCart = matchingInCart.reduce((s, ci) => s + ci.quantity, 0);

                  return (
                    <div
                      key={item.id}
                      onClick={() => setSelectedItem(item)}
                      className={`flex gap-3 rounded-2xl border border-zinc-200 bg-white p-3.5 transition ${
                        isSoldOut ? 'opacity-60' : 'cursor-pointer hover:border-orange-300'
                      }`}
                    >
                      {item.image_url && (
                        <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-zinc-100">
                          <img src={item.image_url} alt={item.name} className="h-full w-full object-cover" />
                        </div>
                      )}
                      <div className="flex min-w-0 flex-1 flex-col justify-between">
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-sm font-semibold text-zinc-900">{item.name}</h3>
                            <span className="shrink-0 font-mono text-sm font-bold text-zinc-900">
                              {fmt(item.price_poisha)}
                            </span>
                          </div>
                          {item.description && (
                            <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{item.description}</p>
                          )}
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                            <Clock className="h-3 w-3" />
                            <span>{item.preparation_minutes}m</span>
                            {isSoldOut && <StatusBadge tone="danger">Sold Out</StatusBadge>}
                          </div>

                          {!isSoldOut && orderingEnabled && (
                            <div onClick={(e) => e.stopPropagation()}>
                              {qtyInCart > 0 && matchingInCart.length === 1 ? (
                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={() => updateQty(matchingInCart[0].key, -1)}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-800 hover:bg-zinc-100"
                                  >
                                    <Minus className="h-3.5 w-3.5" />
                                  </button>
                                  <span className="w-5 text-center font-mono text-xs font-bold">{qtyInCart}</span>
                                  <button
                                    onClick={() => updateQty(matchingInCart[0].key, 1)}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#C2410C] text-white hover:bg-[#9A3412]"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  onClick={() => {
                                    if (item.variants.length === 0 && item.addons.length === 0) {
                                      addToCart(item);
                                    } else {
                                      setSelectedItem(item);
                                    }
                                  }}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-[#C2410C] hover:bg-orange-100"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  {qtyInCart > 0 ? `Added (${qtyInCart})` : 'Add'}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </main>

      {totalQty > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-zinc-200 bg-white/95 p-4 backdrop-blur">
          <div className="mx-auto max-w-4xl">
            <button
              onClick={() => setCheckoutOpen(true)}
              className="flex min-h-[48px] w-full items-center justify-between rounded-2xl bg-[#C2410C] px-5 py-3 text-white shadow-lg transition hover:bg-[#9A3412]"
            >
              <span className="flex items-center gap-2.5 text-sm font-semibold">
                <span className="rounded-full bg-white/20 px-2.5 py-0.5 font-mono text-xs font-bold">
                  {totalQty}
                </span>
                Checkout Order
              </span>
              <span className="font-mono text-base font-bold">{fmt(calcCartSubtotal(cart))}</span>
            </button>
          </div>
        </div>
      )}

      {selectedItem && (
        <ItemDetailModal
          item={selectedItem}
          orderingEnabled={orderingEnabled}
          onClose={() => setSelectedItem(null)}
          onAdd={addToCart}
        />
      )}

      {checkoutOpen && (
        <CheckoutModal
          cart={cart}
          restaurant={restaurant}
          settings={settings}
          tableId={tableId}
          tableNumber={tableNumber}
          activeCoupons={activeCoupons}
          onClose={() => setCheckoutOpen(false)}
          onPlaced={handleOrderPlaced}
        />
      )}

      <footer className="mx-auto mt-12 max-w-4xl px-4 text-center text-xs text-zinc-400">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="h-3.5 w-3.5" />
          Powered by QR Dine · Server-verified pricing & session protection
        </span>
      </footer>
    </div>
  );
}
