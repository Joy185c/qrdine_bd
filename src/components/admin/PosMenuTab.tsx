'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { Plus, ShoppingBag, Image as ImageIcon, Loader2, Check, Tag, Upload } from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';

function fmt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

interface Category {
  id: string;
  name: string;
}

interface MenuItem {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  price_poisha: number;
  availability_status: string;
  preparation_minutes: number;
  image_url: string | null;
  is_published: boolean;
}

interface TableRow {
  id: string;
  table_number: string;
  display_name: string;
}

interface ImageSuggestion {
  id: string;
  title: string;
  image_url: string;
  alt_text: string;
}

export function PosOrderPanel({ onCreated }: { onCreated: () => void }) {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [tables, setTables] = useState<TableRow[]>([]);
  const [cart, setCart] = useState<Array<{ item: MenuItem; qty: number }>>([]);
  const [tableId, setTableId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'online' | 'pay_after_meal'>('cash');
  const [markPaid, setMarkPaid] = useState(true);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    Promise.all([fetch('/api/restaurant/menu'), fetch('/api/restaurant/tables')]).then(async ([mRes, tRes]) => {
      if (mRes.ok) {
        const md = await mRes.json();
        setItems(md.items || []);
      }
      if (tRes.ok) {
        const td = await tRes.json();
        setTables(td.tables || []);
      }
      setLoading(false);
    });
  }, []);

  function addItem(item: MenuItem) {
    setCart((prev) => {
      const ex = prev.find((c) => c.item.id === item.id);
      if (ex) return prev.map((c) => (c.item.id === item.id ? { ...c, qty: c.qty + 1 } : c));
      return [...prev, { item, qty: 1 }];
    });
  }

  async function submitPosOrder(e: React.FormEvent) {
    e.preventDefault();
    if (cart.length === 0) return;
    setErr('');
    setMsg('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/restaurant/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tableId: tableId || null,
          orderSource: tableId ? 'staff_pos' : 'takeaway',
          paymentMethod,
          markCashPaidNow: paymentMethod === 'cash' && markPaid,
          customerName: customerName.trim() || undefined,
          idempotencyKey: `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
          items: cart.map((c) => ({ menuItemId: c.item.id, quantity: c.qty })),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setErr(d.error || 'Could not create POS order');
      } else {
        setMsg(`Created POS Ticket #${d.order.tokenNumber}`);
        setCart([]);
        setCustomerName('');
        onCreated();
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;

  const total = cart.reduce((s, c) => s + Number(c.item.price_poisha) * c.qty, 0);

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="space-y-3 lg:col-span-7">
        <h3 className="text-sm font-bold text-zinc-900">Select Items for POS Ticket</h3>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {items
            .filter((i) => i.availability_status !== 'sold_out')
            .map((item) => (
              <button
                key={item.id}
                onClick={() => addItem(item)}
                className="flex items-center justify-between rounded-xl border border-zinc-200 bg-white p-3 text-left hover:border-orange-300"
              >
                <div className="min-w-0 pr-2">
                  <p className="truncate text-sm font-semibold text-zinc-900">{item.name}</p>
                  <p className="font-mono text-xs text-zinc-500">{fmt(item.price_poisha)}</p>
                </div>
                <Plus className="h-4 w-4 shrink-0 text-[#C2410C]" />
              </button>
            ))}
        </div>
      </div>

      <form onSubmit={submitPosOrder} className="rounded-2xl border border-zinc-200 bg-white p-5 lg:col-span-5">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-[#C2410C]" />
          <h3 className="text-sm font-bold text-zinc-900">New Staff POS Order</h3>
        </div>

        <div className="mt-4 space-y-2 border-y border-zinc-100 py-3">
          {cart.length === 0 ? (
            <p className="text-xs text-zinc-400">Tap items on the left to add them to this ticket.</p>
          ) : (
            cart.map((c) => (
              <div key={c.item.id} className="flex items-center justify-between text-xs">
                <span className="font-medium text-zinc-800">
                  {c.qty}x {c.item.name}
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono">{fmt(Number(c.item.price_poisha) * c.qty)}</span>
                  <button
                    type="button"
                    onClick={() => setCart((p) => p.filter((x) => x.item.id !== c.item.id))}
                    className="text-rose-600 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="mt-3 flex justify-between text-sm font-bold">
          <span>Estimated Subtotal</span>
          <span className="font-mono">{fmt(total)}</span>
        </div>

        <div className="mt-4 space-y-3">
          <select
            value={tableId}
            onChange={(e) => setTableId(e.target.value)}
            className="h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
          >
            <option value="">Takeaway / Counter Order</option>
            {tables.map((t) => (
              <option key={t.id} value={t.id}>
                Table {t.table_number} ({t.display_name})
              </option>
            ))}
          </select>

          <input
            placeholder="Guest name (optional)"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            className="h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
          />

          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'online' | 'pay_after_meal')}
            className="h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
          >
            <option value="cash">Cash</option>
            <option value="pay_after_meal">Pay After Meal</option>
            <option value="online">Online Payment</option>
          </select>

          {paymentMethod === 'cash' && (
            <label className="flex items-center gap-2 text-xs text-zinc-700">
              <input type="checkbox" checked={markPaid} onChange={(e) => setMarkPaid(e.target.checked)} />
              Mark cash received immediately
            </label>
          )}
        </div>

        {err && <p className="mt-3 text-xs text-rose-600">{err}</p>}
        {msg && <p className="mt-3 text-xs font-semibold text-emerald-700">{msg}</p>}

        <button
          type="submit"
          disabled={cart.length === 0 || submitting}
          className="mt-4 flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#C2410C] text-sm font-semibold text-white hover:bg-[#9A3412] disabled:opacity-50"
        >
          {submitting ? 'Creating Ticket...' : 'Create POS Order'}
        </button>
      </form>
    </div>
  );
}

export function MenuManagerPanel() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  // New Category
  const [catName, setCatName] = useState('');
  // New Item
  const [itemCatId, setItemCatId] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemPriceBdt, setItemPriceBdt] = useState('250');
  const [prepMins, setPrepMins] = useState('15');
  const [suggestions, setSuggestions] = useState<ImageSuggestion[]>([]);
  const [selectedAsset, setSelectedAsset] = useState<ImageSuggestion | null>(null);
  const [uploadedImageUrl, setUploadedImageUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/restaurant/menu');
    if (res.ok) {
      const d = await res.json();
      setCategories(d.categories || []);
      setItems(d.items || []);
      if (!itemCatId && d.categories?.length > 0) setItemCatId(d.categories[0].id);
    }
    setLoading(false);
  }, [itemCatId]);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  async function suggestImages(kw: string) {
    const res = await fetch(`/api/restaurant/menu?suggestImage=${encodeURIComponent(kw)}`);
    if (res.ok) {
      const d = await res.json();
      setSuggestions(d.suggestions || []);
    }
  }

  async function createCategory(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    const res = await fetch('/api/restaurant/menu', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entity: 'category', name: catName }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Failed to add category');
    else {
      setCatName('');
      load();
    }
  }

  async function uploadItemPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr('');
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/restaurant/upload', { method: 'POST', body: fd });
      const d = await res.json();
      if (!res.ok) {
        setErr(d.error || 'Image upload failed');
      } else {
        setUploadedImageUrl(d.url);
        setSelectedAsset(null);
      }
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function createItem(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    const chosenUrl = uploadedImageUrl ?? selectedAsset?.image_url ?? null;
    const res = await fetch('/api/restaurant/menu', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entity: 'item',
        categoryId: itemCatId,
        name: itemName,
        pricePoisha: Math.round(Number(itemPriceBdt) * 100),
        preparationMinutes: Number(prepMins) || 15,
        imageUrl: chosenUrl,
        imageAssetId: uploadedImageUrl ? null : selectedAsset?.id ?? null,
        approveImage: Boolean(chosenUrl),
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Failed to add item');
    else {
      setItemName('');
      setSelectedAsset(null);
      setUploadedImageUrl(null);
      load();
    }
  }

  async function toggleAvailability(item: MenuItem) {
    const next = item.availability_status === 'sold_out' ? 'in_stock' : 'sold_out';
    await fetch('/api/restaurant/menu', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: item.id, availabilityStatus: next }),
    });
    load();
  }

  if (loading) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;

  return (
    <div className="space-y-6">
      {err && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">{err}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <form onSubmit={createCategory} className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h3 className="text-sm font-bold text-zinc-900">Add Menu Category</h3>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              required
              placeholder="e.g. Chef Specials"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              className="h-10 flex-1 rounded-xl border border-zinc-300 px-3 text-sm"
            />
            <button
              type="submit"
              className="min-h-[40px] shrink-0 rounded-xl bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              Add Category
            </button>
          </div>
        </form>

        <form onSubmit={createItem} className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h3 className="text-sm font-bold text-zinc-900">Add Menu Item</h3>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <select
              value={itemCatId}
              onChange={(e) => setItemCatId(e.target.value)}
              className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              required
              placeholder="Food item name"
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <input
              required
              type="number"
              min="1"
              placeholder="Price (BDT)"
              value={itemPriceBdt}
              onChange={(e) => setItemPriceBdt(e.target.value)}
              className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <input
              required
              type="number"
              min="1"
              placeholder="Prep mins"
              value={prepMins}
              onChange={(e) => setPrepMins(e.target.value)}
              className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => suggestImages(itemName || 'biryani')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
              >
                <ImageIcon className="h-3.5 w-3.5" />
                Suggest Image
              </button>
              <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50">
                <Upload className="h-3.5 w-3.5" />
                {uploading ? 'Uploading...' : 'Upload Photo'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={uploadItemPhoto}
                  disabled={uploading}
                  className="sr-only"
                />
              </label>
            </div>
            <button
              type="submit"
              className="min-h-[38px] rounded-xl bg-[#C2410C] px-4 text-xs font-semibold text-white hover:bg-[#9A3412]"
            >
              Create Item
            </button>
          </div>

          {uploadedImageUrl && (
            <div className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-2 text-xs">
              <img src={uploadedImageUrl} alt="Uploaded preview" className="h-12 w-12 rounded-lg object-cover" />
              <span className="flex-1 font-medium text-emerald-900">Photo uploaded & ready to attach</span>
              <button
                type="button"
                onClick={() => setUploadedImageUrl(null)}
                className="text-rose-700 hover:underline"
              >
                Remove
              </button>
            </div>
          )}

          {suggestions.length > 0 && (
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              {suggestions.map((sg) => (
                <button
                  key={sg.id}
                  type="button"
                  onClick={() => setSelectedAsset(sg)}
                  className={`relative shrink-0 overflow-hidden rounded-xl border p-1 text-left ${
                    selectedAsset?.id === sg.id ? 'border-[#C2410C] bg-orange-50' : 'border-zinc-200'
                  }`}
                >
                  <img src={sg.image_url} alt={sg.alt_text} className="h-12 w-16 rounded-lg object-cover" />
                  <p className="mt-1 w-16 truncate text-[10px] text-zinc-700">{sg.title}</p>
                  {selectedAsset?.id === sg.id && (
                    <Check className="absolute right-1.5 top-1.5 h-3.5 w-3.5 rounded-full bg-[#C2410C] p-0.5 text-white" />
                  )}
                </button>
              ))}
            </div>
          )}
        </form>
      </div>

      {/* Menu List */}
      <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[600px] text-left text-sm">
          <thead className="border-b border-zinc-200 bg-zinc-50 text-xs font-semibold uppercase text-zinc-500">
            <tr>
              <th className="px-4 py-3">Item</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Price</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Quick Toggle</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {items.map((it) => {
              const cat = categories.find((c) => c.id === it.category_id);
              return (
                <tr key={it.id}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      {it.image_url && (
                        <img src={it.image_url} alt={it.name} className="h-10 w-10 rounded-lg object-cover" />
                      )}
                      <div>
                        <p className="font-semibold text-zinc-900">{it.name}</p>
                        <p className="text-xs text-zinc-500">~{it.preparation_minutes}m prep</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-zinc-600">
                    <span className="inline-flex items-center gap-1">
                      <Tag className="h-3 w-3" />
                      {cat?.name || '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono font-semibold text-zinc-900">{fmt(it.price_poisha)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge tone={orderStatusTone(it.availability_status)}>
                      {it.availability_status.replace('_', ' ')}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => toggleAvailability(it)}
                      className="min-h-[32px] rounded-lg border border-zinc-200 px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                    >
                      {it.availability_status === 'sold_out' ? 'Mark In Stock' : 'Mark Sold Out'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}
