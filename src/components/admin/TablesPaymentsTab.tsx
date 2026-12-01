'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { QrCode, RefreshCw, Bell, CheckCircle2, Lock, Loader2, ExternalLink, Printer } from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';

function fmt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

interface TableRow {
  id: string;
  table_number: string;
  display_name: string;
  seats_count: number;
  status: string;
  opaque_code: string | null;
  token_version: number | null;
}

interface ServiceReq {
  id: string;
  request_type: string;
  note: string | null;
  table_number: string | null;
  created_at: string;
}

export function TablesQrPanel() {
  const [tables, setTables] = useState<TableRow[]>([]);
  const [counterQrs, setCounterQrs] = useState<Array<{ id: string; label: string; opaque_code: string; qr_type: string }>>([]);
  const [requests, setRequests] = useState<ServiceReq[]>([]);
  const [qrPreviews, setQrPreviews] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  // Create table form
  const [tableNumber, setTableNumber] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [seatsCount, setSeatsCount] = useState('4');

  const load = useCallback(async () => {
    const res = await fetch('/api/restaurant/tables');
    if (res.ok) {
      const d = await res.json();
      setTables(d.tables || []);
      setCounterQrs(d.counterQrs || []);
      setRequests(d.serviceRequests || []);

      const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
      const previews: Record<string, string> = {};
      for (const t of d.tables || []) {
        if (t.opaque_code) {
          previews[t.opaque_code] = await QRCode.toDataURL(`${origin}/q/${t.opaque_code}`, { width: 220, margin: 1 });
        }
      }
      for (const cq of d.counterQrs || []) {
        if (cq.opaque_code) {
          previews[cq.opaque_code] = await QRCode.toDataURL(`${origin}/q/${cq.opaque_code}`, { width: 220, margin: 1 });
        }
      }
      setQrPreviews(previews);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  async function createTable(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    const res = await fetch('/api/restaurant/tables', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_table',
        tableNumber,
        displayName,
        seatsCount: Number(seatsCount) || 4,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Could not create table');
    else {
      setTableNumber('');
      setDisplayName('');
      load();
    }
  }

  async function regenerateQr(tableId: string) {
    if (!confirm('Regenerate QR code? Old printed QR codes for this table will immediately stop working.')) return;
    await fetch('/api/restaurant/tables', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'regenerate_qr', tableId, reason: 'Rotated from admin panel' }),
    });
    load();
  }

  async function resolveRequest(serviceRequestId: string) {
    await fetch('/api/restaurant/tables', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resolve_service_request', serviceRequestId }),
    });
    load();
  }

  function printAllQrs() {
    const cards: Array<{ title: string; subtitle: string; code: string; img: string }> = [];
    for (const t of tables) {
      if (t.opaque_code && qrPreviews[t.opaque_code]) {
        cards.push({
          title: `Table ${t.table_number}`,
          subtitle: `${t.display_name} · ${t.seats_count} seats`,
          code: t.opaque_code,
          img: qrPreviews[t.opaque_code],
        });
      }
    }
    for (const cq of counterQrs) {
      if (cq.opaque_code && qrPreviews[cq.opaque_code]) {
        cards.push({
          title: cq.label,
          subtitle: `${cq.qr_type.toUpperCase()} QR`,
          code: cq.opaque_code,
          img: qrPreviews[cq.opaque_code],
        });
      }
    }
    if (cards.length === 0) return;

    const escapeHtml = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) return;
    w.document.write(`<!DOCTYPE html>
<html><head><title>QR Dine — Printable Table QR Cards</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; color: #18181b; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; }
  .card { border: 1.5px solid #e4e4e7; border-radius: 14px; padding: 18px; text-align: center; break-inside: avoid; }
  .brand { font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #c2410c; }
  h2 { margin: 6px 0 2px; font-size: 18px; }
  .sub { font-size: 12px; color: #52525b; margin-bottom: 12px; }
  img { width: 170px; height: 170px; display: block; margin: 0 auto 10px; }
  .cta { font-size: 12px; font-weight: 600; color: #18181b; }
  .code { font-family: monospace; font-size: 10px; color: #71717a; margin-top: 4px; }
  @media print { body { margin: 10px; } }
</style></head>
<body>
  <div class="grid">
    ${cards
      .map(
        (c) => `<div class="card">
          <div class="brand">QR Dine · Scan to Order</div>
          <h2>${escapeHtml(c.title)}</h2>
          <div class="sub">${escapeHtml(c.subtitle)}</div>
          <img src="${c.img}" alt="${escapeHtml(c.title)}" />
          <div class="cta">Scan with phone camera to view menu & order</div>
          <div class="code">${escapeHtml(c.code)}</div>
        </div>`
      )
      .join('')}
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body></html>`);
    w.document.close();
  }

  if (loading) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;

  return (
    <div className="space-y-6">
      {err && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">{err}</div>}

      {requests.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-900">
            <Bell className="h-4 w-4" />
            Open Guest Service Requests ({requests.length})
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {requests.map((r) => (
              <div key={r.id} className="flex items-center justify-between rounded-xl bg-white p-3 shadow-xs">
                <div>
                  <p className="text-sm font-semibold text-zinc-900">
                    Table {r.table_number || '—'} · {r.request_type.replace('_', ' ')}
                  </p>
                  {r.note && <p className="text-xs text-zinc-500">{r.note}</p>}
                </div>
                <button
                  onClick={() => resolveRequest(r.id)}
                  className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Resolve
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={createTable} className="flex flex-wrap items-end gap-3 rounded-2xl border border-zinc-200 bg-white p-5">
        <div>
          <label className="block text-xs font-medium text-zinc-600">Table #</label>
          <input
            required
            placeholder="T7"
            value={tableNumber}
            onChange={(e) => setTableNumber(e.target.value)}
            className="mt-1 h-10 w-24 rounded-xl border border-zinc-300 px-3 text-sm"
          />
        </div>
        <div className="min-w-[180px] flex-1">
          <label className="block text-xs font-medium text-zinc-600">Display Name</label>
          <input
            required
            placeholder="Window Booth"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-zinc-600">Seats</label>
          <input
            type="number"
            min="1"
            max="20"
            value={seatsCount}
            onChange={(e) => setSeatsCount(e.target.value)}
            className="mt-1 h-10 w-20 rounded-xl border border-zinc-300 px-3 text-sm"
          />
        </div>
        <button
          type="submit"
          className="min-h-[40px] rounded-xl bg-[#C2410C] px-4 text-xs font-semibold text-white hover:bg-[#9A3412]"
        >
          Add Table + QR
        </button>
        <button
          type="button"
          onClick={printAllQrs}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-4 text-xs font-semibold text-zinc-800 hover:bg-zinc-50"
        >
          <Printer className="h-4 w-4" />
          Print QR Cards
        </button>
      </form>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((t) => (
          <div key={t.id} className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="flex items-start justify-between">
              <div>
                <p className="font-mono text-base font-bold text-zinc-900">
                  {t.table_number} · {t.display_name}
                </p>
                <p className="text-xs text-zinc-500">
                  {t.seats_count} seats · QR v{t.token_version ?? 1}
                </p>
              </div>
              <StatusBadge tone={orderStatusTone(t.status)}>{t.status}</StatusBadge>
            </div>

            {t.opaque_code && (
              <div className="my-4 flex items-center gap-3 rounded-xl border border-zinc-100 bg-zinc-50 p-3">
                {qrPreviews[t.opaque_code] ? (
                  <img src={qrPreviews[t.opaque_code]} alt={`QR ${t.table_number}`} className="h-20 w-20 rounded-lg bg-white p-1" />
                ) : (
                  <QrCode className="h-16 w-16 text-zinc-400" />
                )}
                <div className="min-w-0 flex-1 text-xs">
                  <p className="truncate font-mono font-semibold text-zinc-800">{t.opaque_code}</p>
                  <Link
                    href={`/q/${t.opaque_code}`}
                    target="_blank"
                    className="mt-1 inline-flex items-center gap-1 font-medium text-[#C2410C] hover:underline"
                  >
                    Open QR Link
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            )}

            <button
              onClick={() => regenerateQr(t.id)}
              className="flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Rotate QR Token
            </button>
          </div>
        ))}
      </div>

      {counterQrs.length > 0 && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h3 className="text-sm font-bold text-zinc-900">Counter / Takeaway QR Codes</h3>
          <div className="mt-3 flex flex-wrap gap-3">
            {counterQrs.map((cq) => (
              <Link
                key={cq.id}
                href={`/q/${cq.opaque_code}`}
                target="_blank"
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-800 hover:border-orange-300"
              >
                <QrCode className="h-4 w-4 text-[#C2410C]" />
                {cq.label} ({cq.qr_type})
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface PaymentRow {
  id: string;
  order_id: string;
  token_number: string;
  method: string;
  status: string;
  amount_poisha: number | string;
  refunded_amount_poisha: number | string;
  customer_name: string | null;
}

interface RefundRow {
  id: string;
  token_number: string;
  amount_poisha: number | string;
  reason: string;
  status: string;
}

interface ClosingRow {
  id: string;
  business_date: string;
  expected_cash_poisha: number | string;
  counted_cash_poisha: number | string;
  variance_poisha: number | string;
  net_sales_poisha: number | string;
}

export function PaymentsClosingPanel() {
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [closings, setClosings] = useState<ClosingRow[]>([]);
  const [summary, setSummary] = useState<{
    cashSalesPoisha: number;
    onlineSalesPoisha: number;
    refundsPoisha: number;
    grossSalesPoisha: number;
  } | null>(null);
  const [businessDate, setBusinessDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const [openingCashBdt, setOpeningCashBdt] = useState('2000');
  const [countedCashBdt, setCountedCashBdt] = useState('2000');
  const [varianceReason, setVarianceReason] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/restaurant/payments');
    if (res.ok) {
      const d = await res.json();
      setPayments(d.payments || []);
      setRefunds(d.refunds || []);
      setClosings(d.closings || []);
      setSummary(d.todaySummary);
      setBusinessDate(d.businessDate || '');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  async function verifyCash(orderId: string, amountPoisha: number) {
    setErr('');
    setMsg('');
    const res = await fetch('/api/restaurant/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'verify_cash',
        orderId,
        receivedAmountPoisha: amountPoisha,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Cash verification failed');
    else {
      setMsg('Cash payment verified and posted to ledger.');
      load();
    }
  }

  async function requestRefund(orderId: string, maxAmountPoisha: number) {
    const reason = window.prompt('Refund reason:');
    if (!reason) return;
    setErr('');
    const res = await fetch('/api/restaurant/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'request_refund',
        orderId,
        amountPoisha: maxAmountPoisha,
        refundType: 'full',
        reason,
        idempotencyKey: `rf-${orderId}-${Date.now()}`,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Refund request failed');
    else {
      setMsg('Refund request submitted.');
      load();
    }
  }

  async function decideRefund(refundId: string, decision: 'approve' | 'reject') {
    setErr('');
    const res = await fetch('/api/restaurant/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve_refund', refundId, decision }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Refund action failed');
    else load();
  }

  function printReceipt(p: PaymentRow) {
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const w = window.open('', '_blank', 'width=420,height=600');
    if (!w) return;
    w.document.write(`<!DOCTYPE html>
<html><head><title>Receipt #${esc(p.token_number)}</title>
<style>
  body { font-family: ui-monospace, monospace; max-width: 300px; margin: 20px auto; color: #111; font-size: 13px; }
  h2 { margin: 0 0 4px; text-align: center; font-size: 16px; }
  .center { text-align: center; color: #555; font-size: 11px; margin-bottom: 12px; }
  .line { border-top: 1px dashed #999; margin: 10px 0; }
  .row { display: flex; justify-content: space-between; margin: 4px 0; }
  .total { font-weight: 700; font-size: 15px; }
</style></head>
<body>
  <h2>QR Dine Receipt</h2>
  <div class="center">Business Day ${esc(businessDate || new Date().toISOString().slice(0, 10))}</div>
  <div class="line"></div>
  <div class="row"><span>Token</span><strong>#${esc(p.token_number)}</strong></div>
  <div class="row"><span>Customer</span><span>${esc(p.customer_name || 'Walk-in / Guest')}</span></div>
  <div class="row"><span>Method</span><span>${esc(p.method.toUpperCase())}</span></div>
  <div class="row"><span>Payment Status</span><span>${esc(p.status.toUpperCase())}</span></div>
  <div class="line"></div>
  <div class="row total"><span>Total Paid</span><span>${esc(fmt(p.amount_poisha))}</span></div>
  ${Number(p.refunded_amount_poisha) > 0 ? `<div class="row"><span>Refunded</span><span>-${esc(fmt(p.refunded_amount_poisha))}</span></div>` : ''}
  <div class="line"></div>
  <div class="center">Thank you for dining with us!</div>
  <script>window.onload = function() { window.print(); };</script>
</body></html>`);
    w.document.close();
  }

  async function submitClosing(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    const res = await fetch('/api/restaurant/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'daily_closing',
        openingCashPoisha: Math.round(Number(openingCashBdt) * 100),
        countedCashPoisha: Math.round(Number(countedCashBdt) * 100),
        varianceReason: varianceReason.trim() || undefined,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Daily closing failed');
    else {
      setMsg(`Locked daily closing for ${businessDate}.`);
      load();
    }
  }

  if (loading) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;

  return (
    <div className="space-y-6">
      {err && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">{err}</div>}
      {msg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{msg}</div>}

      {summary && (
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-xs text-zinc-500">Today Gross ({businessDate})</p>
            <p className="mt-1 font-mono text-xl font-bold">{fmt(summary.grossSalesPoisha)}</p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-xs text-zinc-500">Cash Verified</p>
            <p className="mt-1 font-mono text-xl font-bold">{fmt(summary.cashSalesPoisha)}</p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-xs text-zinc-500">Online Sales</p>
            <p className="mt-1 font-mono text-xl font-bold">{fmt(summary.onlineSalesPoisha)}</p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-xs text-zinc-500">Refunds</p>
            <p className="mt-1 font-mono text-xl font-bold text-rose-700">{fmt(summary.refundsPoisha)}</p>
          </div>
        </div>
      )}

      {/* Payments Table */}
      <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
        <div className="border-b border-zinc-200 px-4 py-3 text-sm font-bold text-zinc-900">
          Payments & Cash Drawer Queue
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-zinc-50 text-xs font-semibold uppercase text-zinc-500">
              <tr>
                <th className="px-4 py-2.5">Token</th>
                <th className="px-4 py-2.5">Method</th>
                <th className="px-4 py-2.5">Amount</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {payments.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 font-mono font-semibold">#{p.token_number}</td>
                  <td className="px-4 py-3 capitalize">{p.method.replace('_', ' ')}</td>
                  <td className="px-4 py-3 font-mono font-semibold">{fmt(p.amount_poisha)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge tone={orderStatusTone(p.status)}>{p.status}</StatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {p.method !== 'online' && p.status === 'pending' && (
                      <button
                        onClick={() => verifyCash(p.order_id, Number(p.amount_poisha))}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Verify Cash
                      </button>
                    )}
                    {p.status === 'paid' && (
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          onClick={() => printReceipt(p)}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          Receipt
                        </button>
                        <button
                          onClick={() => requestRefund(p.order_id, Number(p.amount_poisha))}
                          className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          Request Refund
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Refund Approvals */}
      {refunds.length > 0 && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h3 className="text-sm font-bold text-zinc-900">Refund Requests</h3>
          <div className="mt-3 space-y-2">
            {refunds.map((rf) => (
              <div key={rf.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-100 p-3 text-xs">
                <div>
                  <span className="font-mono font-bold">#{rf.token_number}</span> · {fmt(rf.amount_poisha)} · {rf.reason}
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge tone={orderStatusTone(rf.status)}>{rf.status}</StatusBadge>
                  {rf.status === 'requested' && (
                    <>
                      <button
                        onClick={() => decideRefund(rf.id, 'approve')}
                        className="rounded-lg bg-emerald-700 px-2.5 py-1 font-semibold text-white"
                      >
                        Approve
                      </button>
                      <button
                        onClick={() => decideRefund(rf.id, 'reject')}
                        className="rounded-lg border border-zinc-200 px-2.5 py-1 font-semibold text-zinc-600"
                      >
                        Reject
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Daily Closing */}
      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={submitClosing} className="rounded-2xl border border-zinc-200 bg-white p-5">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-[#C2410C]" />
            <h3 className="text-sm font-bold text-zinc-900">Close & Lock Business Day ({businessDate})</h3>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-zinc-600">Opening Float (BDT)</label>
              <input
                type="number"
                min="0"
                value={openingCashBdt}
                onChange={(e) => setOpeningCashBdt(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-sm font-mono"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-zinc-600">Counted Drawer Cash (BDT)</label>
              <input
                type="number"
                min="0"
                value={countedCashBdt}
                onChange={(e) => setCountedCashBdt(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-sm font-mono"
              />
            </div>
          </div>
          <input
            placeholder="Variance reason (required if counted differs from expected)"
            value={varianceReason}
            onChange={(e) => setVarianceReason(e.target.value)}
            className="mt-3 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
          />
          <button
            type="submit"
            className="mt-4 min-h-[42px] w-full rounded-xl bg-zinc-900 text-xs font-semibold text-white hover:bg-zinc-800"
          >
            Lock Daily Closing Ledger
          </button>
        </form>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h3 className="text-sm font-bold text-zinc-900">Recent Daily Closings</h3>
          <div className="mt-3 space-y-2">
            {closings.length === 0 ? (
              <p className="text-xs text-zinc-400">No closed days yet.</p>
            ) : (
              closings.map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded-xl border border-zinc-100 p-3 text-xs">
                  <div>
                    <p className="font-mono font-bold text-zinc-900">{c.business_date}</p>
                    <p className="text-zinc-500">
                      Expected {fmt(c.expected_cash_poisha)} · Counted {fmt(c.counted_cash_poisha)}
                    </p>
                  </div>
                  <div className="text-right font-mono">
                    <p className="font-semibold text-zinc-900">Net {fmt(c.net_sales_poisha)}</p>
                    <p className={Number(c.variance_poisha) === 0 ? 'text-emerald-700' : 'text-amber-700'}>
                      Var {fmt(c.variance_poisha)}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
