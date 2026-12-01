'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { QrCode, Loader2, LogOut, Receipt, Clock, ArrowRight } from 'lucide-react';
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

function fmt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

export default function CustomerOrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [userName, setUserName] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      const meRes = await fetch('/api/auth/me');
      const me = await meRes.json();
      if (!me.authenticated) {
        router.replace('/login');
        return;
      }
      setUserName(me.user.fullName || me.user.email);

      const ordRes = await fetch('/api/public/customer/orders');
      if (ordRes.ok) {
        const d = await ordRes.json();
        setOrders(d.orders || []);
      }
      setLoading(false);
    }
    load();
  }, [router]);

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
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#C2410C] text-white">
              <QrCode className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-zinc-900">My Orders</p>
              <p className="text-xs text-zinc-500">{userName}</p>
            </div>
          </Link>
          <div className="flex items-center gap-2">
            <Link
              href="/r/demo-bistro"
              className="rounded-xl border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
            >
              Browse Demo Menu
            </Link>
            <button
              onClick={logout}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <h1 className="text-xl font-bold text-zinc-900">Order History</h1>
        <p className="mt-1 text-sm text-zinc-500">All orders placed while signed in across QR Dine restaurants.</p>

        {orders.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-zinc-200 bg-white p-8 text-center">
            <Receipt className="mx-auto h-10 w-10 text-zinc-400" />
            <p className="mt-3 text-sm font-semibold text-zinc-800">No orders yet</p>
            <p className="mt-1 text-xs text-zinc-500">Scan a restaurant QR code or try the Dhaka Spice House menu.</p>
            <Link
              href="/q/qr-demo-t1"
              className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#C2410C] px-5 text-sm font-semibold text-white hover:bg-[#9A3412]"
            >
              Open Demo Table T1
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ) : (
          <div className="mt-6 space-y-3">
            {orders.map((ord) => (
              <div
                key={ord.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-zinc-900">#{ord.token_number}</span>
                    <span className="text-sm font-semibold text-zinc-800">{ord.restaurant_name}</span>
                    <StatusBadge tone={orderStatusTone(ord.status)}>{ord.status}</StatusBadge>
                  </div>
                  <div className="mt-1 flex items-center gap-3 text-xs text-zinc-500">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {new Date(ord.created_at).toLocaleString()}
                    </span>
                    <span className="capitalize">{ord.payment_method.replace('_', ' ')}</span>
                    <StatusBadge tone={orderStatusTone(ord.payment_status)}>{ord.payment_status}</StatusBadge>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-base font-bold text-zinc-900">{fmt(ord.total_poisha)}</span>
                  <Link
                    href={`/r/${ord.restaurant_slug}`}
                    className="rounded-xl border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                  >
                    Order Again
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
