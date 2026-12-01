'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  BarChart3, CreditCard, FileText, ShieldCheck, Download, Search,
  RefreshCw, Loader2, AlertCircle, Printer, Eye, CheckCircle2, RotateCcw,
} from 'lucide-react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from 'recharts';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';

function fmt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

interface OverviewPayload {
  periodDays: number;
  kpis: {
    totalRevenuePoisha: number;
    collectedRevenuePoisha: number;
    netRevenuePoisha: number;
    subscriptionRevenuePoisha: number;
    outstandingDuesPoisha: number;
    totalRefundsPoisha: number;
    failedPaymentsPoisha: number;
    failedPaymentsCount: number;
    paidCount: number;
    pendingCount: number;
    reconciliationCount: number;
    overdueInvoicesCount: number;
    paymentSuccessRatePct: number;
    mrrPoisha: number;
    arrPoisha: number;
  };
  dailyTrend: Array<{
    date: string;
    orderCollectedBdt: number;
    subscriptionBdt: number;
    refundedBdt: number;
    txCount: number;
  }>;
  planBreakdown: Array<{
    plan_code: string;
    plan_name: string;
    subscriber_count: number;
    subscription_revenue_poisha: number | string;
    order_revenue_poisha: number | string;
  }>;
  restaurantBreakdown: Array<{
    id: string;
    name: string;
    slug: string;
    onboarding_status: string;
    collected_poisha: number | string;
    refunded_poisha: number | string;
    outstanding_order_poisha: number | string;
    outstanding_invoice_poisha: number | string;
    failed_count: number;
    total_payments: number;
  }>;
}

interface TxRow {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  token_number: string;
  method: string;
  provider: string;
  status: string;
  amount_poisha: number | string;
  refunded_amount_poisha: number | string;
  needs_reconciliation: boolean;
  retry_count: number;
  failure_reason: string | null;
  gateway_tran_id: string | null;
  created_at: string;
}

interface RefundRow {
  id: string;
  restaurant_name: string;
  token_number: string;
  amount_poisha: number | string;
  refund_type: string;
  reason: string;
  status: string;
  requested_by_email: string | null;
  created_at: string;
}

interface InvoiceRow {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_slug: string;
  restaurant_email: string | null;
  restaurant_address: string | null;
  restaurant_city: string | null;
  invoice_number: string;
  plan_name: string | null;
  amount_poisha: number | string;
  discount_poisha: number | string;
  total_poisha: number | string;
  status: string;
  due_date: string;
  paid_at: string | null;
  gateway_reference: string | null;
  notes: string | null;
  line_items: Array<{ label: string; amountPoisha: number }>;
  created_at: string;
}

interface ReconPayload {
  gateway: {
    provider: string;
    mode: string;
    credentialsConfigured: boolean;
    webhookEndpoint: string;
    callbackEndpoint: string;
    webhookStats: Array<{ processing_status: string; cnt: string }>;
  };
  scan: {
    totalChecked: number;
    discrepancyCount: number;
    flaggedPayments: Array<{
      id: string;
      restaurant_name: string;
      token_number: string;
      amount_poisha: number | string;
      reconciliation_note: string | null;
    }>;
    orderStatusMismatches: Array<{ payment_id: string; restaurant_name: string; token_number: string }>;
    missingLedger: Array<{ payment_id: string; restaurant_name: string; token_number: string }>;
    refundMismatches: Array<{ payment_id: string; restaurant_name: string; token_number: string }>;
  };
  recentWebhooks: Array<{
    id: string;
    provider: string;
    external_event_id: string;
    signature_valid: boolean;
    processing_status: string;
    error_message: string | null;
    restaurant_name: string | null;
    created_at: string;
  }>;
  runs: Array<{
    id: string;
    total_checked: number;
    discrepancy_count: number;
    run_by_email: string | null;
    created_at: string;
  }>;
}

export function FinanceBillingPanel({
  restaurants,
}: {
  restaurants: Array<{ id: string; name: string; slug: string }>;
}) {
  const [subTab, setSubTab] = useState<'overview' | 'transactions' | 'invoices' | 'reconciliation'>('overview');
  const [days, setDays] = useState(30);
  const [overview, setOverview] = useState<OverviewPayload | null>(null);

  // Transactions & Refunds
  const [txRows, setTxRows] = useState<TxRow[]>([]);
  const [refundRows, setRefundRows] = useState<RefundRow[]>([]);
  const [txStatus, setTxStatus] = useState('');
  const [txMethod, setTxMethod] = useState('');
  const [txSearch, setTxSearch] = useState('');
  const [txDetail, setTxDetail] = useState<Record<string, unknown> | null>(null);
  const [txDetailOpen, setTxDetailOpen] = useState(false);

  // Invoices
  const [invRows, setInvRows] = useState<InvoiceRow[]>([]);
  const [invStatus, setInvStatus] = useState('');
  const [invSearch, setInvSearch] = useState('');
  const [newInvRestId, setNewInvRestId] = useState('');
  const [newInvAmountBdt, setNewInvAmountBdt] = useState('1500');
  const [newInvDiscountBdt, setNewInvDiscountBdt] = useState('0');
  const [newInvNotes, setNewInvNotes] = useState('');

  // Reconciliation
  const [recon, setRecon] = useState<ReconPayload | null>(null);

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const loadAll = useCallback(async () => {
    setErr('');
    try {
      const txQs = new URLSearchParams();
      if (txStatus) txQs.set('status', txStatus);
      if (txMethod) txQs.set('method', txMethod);
      if (txSearch.trim()) txQs.set('search', txSearch.trim());

      const invQs = new URLSearchParams();
      if (invStatus) invQs.set('status', invStatus);
      if (invSearch.trim()) invQs.set('search', invSearch.trim());

      const [ovRes, txRes, invRes, recRes] = await Promise.all([
        fetch(`/api/super-admin/finance/overview?days=${days}`),
        fetch(`/api/super-admin/finance/transactions?${txQs.toString()}`),
        fetch(`/api/super-admin/finance/invoices?${invQs.toString()}`),
        fetch('/api/super-admin/finance/reconciliation'),
      ]);

      if (ovRes.ok) setOverview(await ovRes.json());
      if (txRes.ok) {
        const td = await txRes.json();
        setTxRows(td.transactions || []);
        setRefundRows(td.refunds || []);
      }
      if (invRes.ok) {
        const idata = await invRes.json();
        setInvRows(idata.invoices || []);
      }
      if (recRes.ok) setRecon(await recRes.json());
      if (!newInvRestId && restaurants.length > 0) setNewInvRestId(restaurants[0].id);
    } catch {
      setErr('Failed to load finance console');
    } finally {
      setLoading(false);
    }
  }, [days, txStatus, txMethod, txSearch, invStatus, invSearch, restaurants, newInvRestId]);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadAll();
    }, 0);
    return () => clearTimeout(id);
  }, [loadAll]);

  async function openTxDetail(paymentId: string) {
    setTxDetailOpen(true);
    setTxDetail(null);
    const res = await fetch(`/api/super-admin/finance/transactions/${paymentId}`);
    if (res.ok) setTxDetail(await res.json());
  }

  async function recordRetry(paymentId: string) {
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/finance/transactions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'record_retry', paymentId, reason: 'Manual retry check recorded by Super Admin' }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Failed to record retry');
    else {
      setMsg('Payment retry attempt logged.');
      loadAll();
    }
  }

  async function issueRefund(tx: TxRow) {
    const remainingPoisha = Number(tx.amount_poisha) - Number(tx.refunded_amount_poisha);
    const amtStr = window.prompt(`Refund amount in BDT (max ${remainingPoisha / 100}):`, String(remainingPoisha / 100));
    if (!amtStr) return;
    const reason = window.prompt('Refund reason:', 'Platform finance refund');
    if (!reason) return;
    const amountPoisha = Math.round(Number(amtStr) * 100);
    if (!amountPoisha || amountPoisha <= 0) return;

    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/finance/transactions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'issue_refund',
        paymentId: tx.id,
        amountPoisha,
        refundType: amountPoisha === remainingPoisha ? 'full' : 'partial',
        reason,
        idempotencyKey: `sa-rf-${tx.id}-${Date.now()}`,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Refund failed');
    else {
      setMsg(`Refund processed (${d.nextStatus}).`);
      loadAll();
    }
  }

  async function decideRefund(refundId: string, decision: 'approve' | 'reject') {
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/finance/transactions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'decide_refund', refundId, decision }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Refund decision failed');
    else {
      setMsg(`Refund ${decision}d.`);
      loadAll();
    }
  }

  async function createInvoice(e: React.FormEvent) {
    e.preventDefault();
    if (!newInvRestId) return;
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/finance/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        restaurantId: newInvRestId,
        amountPoisha: Math.round(Number(newInvAmountBdt) * 100),
        discountPoisha: Math.round(Number(newInvDiscountBdt || 0) * 100),
        notes: newInvNotes.trim() || undefined,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Invoice creation failed');
    else {
      setMsg(`Created invoice ${d.invoice.invoice_number}.`);
      setNewInvNotes('');
      loadAll();
    }
  }

  async function invoiceAction(invoiceId: string, action: 'mark_paid' | 'void' | 'mark_failed') {
    setErr('');
    setMsg('');
    const gatewayReference = action === 'mark_paid' ? window.prompt('Gateway / Bank Reference:', 'BANK-TXN') || 'MANUAL' : undefined;
    const res = await fetch('/api/super-admin/finance/invoices', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoiceId, action, gatewayReference }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Invoice update failed');
    else {
      setMsg(`Invoice updated (${action}).`);
      loadAll();
    }
  }

  function printInvoice(inv: InvoiceRow) {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const w = window.open('', '_blank', 'width=720,height=800');
    if (!w) return;
    const items = Array.isArray(inv.line_items) && inv.line_items.length > 0
      ? inv.line_items
      : [{ label: inv.plan_name ? `${inv.plan_name} Subscription` : 'Platform Billing', amountPoisha: Number(inv.amount_poisha) }];

    w.document.write(`<!DOCTYPE html>
<html><head><title>Invoice ${esc(inv.invoice_number)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 36px; color: #18181b; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #e4e4e7; padding-bottom: 16px; }
  .brand { font-size: 20px; font-weight: 800; color: #c2410c; }
  table { width: 100%; border-collapse: collapse; margin-top: 24px; font-size: 13px; }
  th, td { border-bottom: 1px solid #e4e4e7; padding: 10px 8px; text-align: left; }
  .right { text-align: right; font-family: monospace; }
  .totals { margin-top: 20px; width: 280px; margin-left: auto; font-size: 13px; }
  .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
  .grand { font-weight: 800; font-size: 16px; border-top: 2px solid #18181b; padding-top: 8px !important; }
</style></head>
<body>
  <div class="head">
    <div><div class="brand">QR Dine</div><div>Platform Billing Invoice</div></div>
    <div style="text-align:right"><strong>${esc(inv.invoice_number)}</strong><br/>Status: ${esc(inv.status.toUpperCase())}<br/>Issued: ${esc(new Date(inv.created_at).toLocaleDateString())}</div>
  </div>
  <div style="margin-top:20px;font-size:13px;">
    <strong>Billed To:</strong> ${esc(inv.restaurant_name)} (/${esc(inv.restaurant_slug)})<br/>
    ${esc(inv.restaurant_email || '')} ${esc(inv.restaurant_address || '')} ${esc(inv.restaurant_city || '')}
  </div>
  <table>
    <thead><tr><th>Description</th><th class="right">Amount</th></tr></thead>
    <tbody>
      ${items.map((li) => `<tr><td>${esc(li.label)}</td><td class="right">${esc(fmt(li.amountPoisha))}</td></tr>`).join('')}
    </tbody>
  </table>
  <div class="totals">
    <div><span>Subtotal</span><span>${esc(fmt(inv.amount_poisha))}</span></div>
    <div><span>Discount</span><span>-${esc(fmt(inv.discount_poisha))}</span></div>
    <div class="grand"><span>Total</span><span>${esc(fmt(inv.total_poisha))}</span></div>
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body></html>`);
    w.document.close();
  }

  async function runReconciliation() {
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/finance/reconciliation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'run_reconciliation' }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Reconciliation scan failed');
    else {
      setMsg(`Reconciliation scan complete: checked ${d.totalChecked} payments, ${d.discrepancyCount} discrepancies found.`);
      loadAll();
    }
  }

  async function resolvePayment(paymentId: string) {
    const note = window.prompt('Resolution note (audit trail):', 'Verified against merchant settlement report');
    if (!note) return;
    const res = await fetch('/api/super-admin/finance/reconciliation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resolve_payment', paymentId, resolutionNote: note }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Failed to resolve');
    else {
      setMsg('Payment discrepancy marked reconciled.');
      loadAll();
    }
  }

  if (loading && !overview) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;

  return (
    <div className="space-y-6">
      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {err}
        </div>
      )}
      {msg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{msg}</div>}

      {/* Finance Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'overview', label: 'Overview & Reports', icon: BarChart3 },
            { id: 'transactions', label: `Transactions & Refunds (${txRows.length})`, icon: CreditCard },
            { id: 'invoices', label: `Invoices (${invRows.length})`, icon: FileText },
            { id: 'reconciliation', label: 'Gateway & Reconciliation', icon: ShieldCheck },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id as typeof subTab)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition ${
                  subTab === t.id ? 'bg-[#C2410C] text-white' : 'bg-white text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="h-9 rounded-xl border border-zinc-300 bg-white px-3 text-xs"
          >
            <option value={7}>Last 7 Days</option>
            <option value={30}>Last 30 Days</option>
            <option value={90}>Last 90 Days</option>
            <option value={365}>Last 365 Days</option>
          </select>
          <a
            href={`/api/super-admin/finance/overview?days=${days}&export=csv`}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </a>
        </div>
      </div>

      {/* 1. Overview & Revenue Analytics */}
      {subTab === 'overview' && overview && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="text-xs text-zinc-500">Total Revenue ({overview.periodDays}d)</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{fmt(overview.kpis.totalRevenuePoisha)}</p>
              <p className="mt-1 text-xs text-zinc-500">
                Net {fmt(overview.kpis.netRevenuePoisha)} · Sub {fmt(overview.kpis.subscriptionRevenuePoisha)}
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="text-xs text-zinc-500">MRR / ARR</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{fmt(overview.kpis.mrrPoisha)}</p>
              <p className="mt-1 text-xs text-zinc-500">ARR {fmt(overview.kpis.arrPoisha)}</p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="text-xs text-zinc-500">Outstanding Dues</p>
              <p className="mt-1 font-mono text-2xl font-bold text-amber-700">{fmt(overview.kpis.outstandingDuesPoisha)}</p>
              <p className="mt-1 text-xs text-zinc-500">
                {overview.kpis.pendingCount} unpaid orders · {overview.kpis.overdueInvoicesCount} overdue inv
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="text-xs text-zinc-500">Success Rate & Refunds</p>
              <p className="mt-1 font-mono text-2xl font-bold text-emerald-700">{overview.kpis.paymentSuccessRatePct}%</p>
              <p className="mt-1 text-xs text-zinc-500">
                Refunds {fmt(overview.kpis.totalRefundsPoisha)} · {overview.kpis.failedPaymentsCount} failed
              </p>
            </div>
          </div>

          {/* Revenue Trend Chart */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="text-sm font-bold text-zinc-900">Revenue & Refund Trend (BDT)</h3>
            <div className="mt-4 h-64 w-full">
              {overview.dailyTrend.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-zinc-400">
                  No financial activity in the selected range.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={overview.dailyTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="orderCollectedBdt" name="Order Payments (৳)" fill="#C2410C" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="subscriptionBdt" name="Subscriptions (৳)" fill="#18181B" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="refundedBdt" name="Refunds (৳)" fill="#E11D48" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Plan Breakdown */}
            <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
              <div className="border-b border-zinc-200 px-4 py-3 text-sm font-bold text-zinc-900">Revenue by Plan</div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-50 uppercase text-zinc-500">
                    <tr>
                      <th className="px-4 py-2.5">Plan</th>
                      <th className="px-4 py-2.5">Tenants</th>
                      <th className="px-4 py-2.5">Sub Revenue</th>
                      <th className="px-4 py-2.5">Order Volume</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {overview.planBreakdown.map((p) => (
                      <tr key={p.plan_code}>
                        <td className="px-4 py-2.5 font-semibold text-zinc-900">{p.plan_name}</td>
                        <td className="px-4 py-2.5 font-mono">{p.subscriber_count}</td>
                        <td className="px-4 py-2.5 font-mono font-semibold">{fmt(p.subscription_revenue_poisha)}</td>
                        <td className="px-4 py-2.5 font-mono">{fmt(p.order_revenue_poisha)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Restaurant Breakdown */}
            <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
              <div className="border-b border-zinc-200 px-4 py-3 text-sm font-bold text-zinc-900">
                Restaurant Financial Summary
              </div>
              <div className="max-h-80 overflow-x-auto overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-50 uppercase text-zinc-500">
                    <tr>
                      <th className="px-4 py-2.5">Restaurant</th>
                      <th className="px-4 py-2.5">Collected</th>
                      <th className="px-4 py-2.5">Dues</th>
                      <th className="px-4 py-2.5">Failed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {overview.restaurantBreakdown.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 font-semibold text-zinc-900">{r.name}</td>
                        <td className="px-4 py-2.5 font-mono">{fmt(r.collected_poisha)}</td>
                        <td className="px-4 py-2.5 font-mono text-amber-700">
                          {fmt(Number(r.outstanding_order_poisha) + Number(r.outstanding_invoice_poisha))}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-rose-700">{r.failed_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. Transactions & Refunds */}
      {subTab === 'transactions' && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2 rounded-2xl border border-zinc-200 bg-white p-3">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-400" />
              <input
                value={txSearch}
                onChange={(e) => setTxSearch(e.target.value)}
                placeholder="Search restaurant, order token, or failure reason..."
                className="h-9 w-full rounded-xl border border-zinc-300 pl-9 pr-3 text-xs"
              />
            </div>
            <select value={txStatus} onChange={(e) => setTxStatus(e.target.value)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
              <option value="">All Statuses</option>
              <option value="paid">Paid</option>
              <option value="pending">Pending</option>
              <option value="initiated">Initiated</option>
              <option value="failed">Failed</option>
              <option value="partially_refunded">Partially Refunded</option>
              <option value="refunded">Refunded</option>
            </select>
            <select value={txMethod} onChange={(e) => setTxMethod(e.target.value)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
              <option value="">All Methods</option>
              <option value="cash">Cash</option>
              <option value="online">Online</option>
            </select>
          </div>

          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 font-semibold uppercase text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5">Restaurant / Token</th>
                    <th className="px-4 py-2.5">Method</th>
                    <th className="px-4 py-2.5">Amount</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {txRows.map((tx) => (
                    <tr key={tx.id}>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-zinc-900">
                          {tx.restaurant_name} · <span className="font-mono">#{tx.token_number}</span>
                        </p>
                        {tx.failure_reason && <p className="text-rose-700">{tx.failure_reason} (retries: {tx.retry_count})</p>}
                      </td>
                      <td className="px-4 py-3 uppercase">{tx.method}</td>
                      <td className="px-4 py-3 font-mono font-semibold">
                        {fmt(tx.amount_poisha)}
                        {Number(tx.refunded_amount_poisha) > 0 && (
                          <span className="block text-[11px] text-rose-700">-{fmt(tx.refunded_amount_poisha)} ref</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={orderStatusTone(tx.status)}>{tx.status.replace('_', ' ')}</StatusBadge>
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-500">{new Date(tx.created_at).toLocaleDateString()}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            onClick={() => openTxDetail(tx.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 font-semibold text-zinc-700 hover:bg-zinc-50"
                          >
                            <Eye className="h-3 w-3" />
                            Detail
                          </button>
                          {['failed', 'pending', 'initiated'].includes(tx.status) && (
                            <button
                              onClick={() => recordRetry(tx.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-200 px-2.5 py-1 font-semibold text-amber-800 hover:bg-amber-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Retry Log
                            </button>
                          )}
                          {['paid', 'partially_refunded'].includes(tx.status) && (
                            <button
                              onClick={() => issueRefund(tx)}
                              className="rounded-lg border border-rose-200 px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-50"
                            >
                              Refund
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

          {/* Refund Requests & History */}
          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <div className="border-b border-zinc-200 px-4 py-3 text-sm font-bold text-zinc-900">
              Platform Refund History & Pending Approvals ({refundRows.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 uppercase text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5">Restaurant / Order</th>
                    <th className="px-4 py-2.5">Amount</th>
                    <th className="px-4 py-2.5">Reason</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {refundRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-zinc-400">
                        No refunds recorded yet.
                      </td>
                    </tr>
                  ) : (
                    refundRows.map((rf) => (
                      <tr key={rf.id}>
                        <td className="px-4 py-2.5 font-semibold">
                          {rf.restaurant_name} · #{rf.token_number}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold">{fmt(rf.amount_poisha)}</td>
                        <td className="px-4 py-2.5 text-zinc-600">{rf.reason}</td>
                        <td className="px-4 py-2.5">
                          <StatusBadge tone={orderStatusTone(rf.status)}>{rf.status}</StatusBadge>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {rf.status === 'requested' && (
                            <div className="inline-flex gap-1.5">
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
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. Centralized Invoices */}
      {subTab === 'invoices' && (
        <div className="space-y-6">
          <form onSubmit={createInvoice} className="grid gap-2 rounded-2xl border border-zinc-200 bg-white p-4 sm:grid-cols-5">
            <select
              value={newInvRestId}
              onChange={(e) => setNewInvRestId(e.target.value)}
              className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
            >
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <input
              required
              type="number"
              min="1"
              placeholder="Amount (BDT)"
              value={newInvAmountBdt}
              onChange={(e) => setNewInvAmountBdt(e.target.value)}
              className="h-9 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
            />
            <input
              type="number"
              min="0"
              placeholder="Discount (BDT)"
              value={newInvDiscountBdt}
              onChange={(e) => setNewInvDiscountBdt(e.target.value)}
              className="h-9 rounded-xl border border-zinc-300 px-3 font-mono text-xs"
            />
            <input
              placeholder="Line item / notes"
              value={newInvNotes}
              onChange={(e) => setNewInvNotes(e.target.value)}
              className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <button type="submit" className="h-9 rounded-xl bg-[#C2410C] px-3 text-xs font-semibold text-white">
              Create Invoice
            </button>
          </form>

          <div className="flex flex-wrap gap-2 rounded-2xl border border-zinc-200 bg-white p-3">
            <input
              value={invSearch}
              onChange={(e) => setInvSearch(e.target.value)}
              placeholder="Search invoice # or restaurant..."
              className="h-9 min-w-[200px] flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <select value={invStatus} onChange={(e) => setInvStatus(e.target.value)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
              <option value="">All Statuses</option>
              <option value="open">Open</option>
              <option value="paid">Paid</option>
              <option value="failed">Failed</option>
              <option value="void">Void</option>
            </select>
          </div>

          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 font-semibold uppercase text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5">Invoice #</th>
                    <th className="px-4 py-2.5">Restaurant</th>
                    <th className="px-4 py-2.5">Total</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Due Date</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {invRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-zinc-400">
                        No invoices found.
                      </td>
                    </tr>
                  ) : (
                    invRows.map((inv) => (
                      <tr key={inv.id}>
                        <td className="px-4 py-2.5 font-mono font-semibold text-zinc-900">{inv.invoice_number}</td>
                        <td className="px-4 py-2.5">{inv.restaurant_name}</td>
                        <td className="px-4 py-2.5 font-mono font-semibold">{fmt(inv.total_poisha)}</td>
                        <td className="px-4 py-2.5">
                          <StatusBadge tone={orderStatusTone(inv.status)}>{inv.status}</StatusBadge>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-zinc-500">{new Date(inv.due_date).toLocaleDateString()}</td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <button
                              onClick={() => printInvoice(inv)}
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 font-semibold text-zinc-700 hover:bg-zinc-50"
                            >
                              <Printer className="h-3 w-3" />
                              Print
                            </button>
                            {['open', 'failed'].includes(inv.status) && (
                              <button
                                onClick={() => invoiceAction(inv.id, 'mark_paid')}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 font-semibold text-white"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                Mark Paid
                              </button>
                            )}
                            {inv.status !== 'void' && (
                              <button
                                onClick={() => invoiceAction(inv.id, 'void')}
                                className="rounded-lg border border-rose-200 px-2.5 py-1 font-semibold text-rose-700"
                              >
                                Void
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 4. Gateway Monitoring & Financial Reconciliation */}
      {subTab === 'reconciliation' && recon && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-zinc-900">SSLCommerz Gateway Status</h3>
                <StatusBadge tone={recon.gateway.credentialsConfigured ? 'success' : 'warning'}>
                  {recon.gateway.mode} · {recon.gateway.credentialsConfigured ? 'Configured' : 'Keys Not Set'}
                </StatusBadge>
              </div>
              <p className="mt-2 text-xs text-zinc-600">
                Webhook: <code className="font-mono">{recon.gateway.webhookEndpoint}</code>
              </p>
              {!recon.gateway.credentialsConfigured && (
                <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                  Gateway credentials (`SSLCOMMERZ_STORE_ID` / `SSLCOMMERZ_STORE_PASSWORD`) are not configured in this environment. Live transactions remain disabled.
                </p>
              )}
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-5">
              <div>
                <h3 className="text-sm font-bold text-zinc-900">Financial Reconciliation</h3>
                <p className="mt-1 text-xs text-zinc-600">
                  Checked {recon.scan.totalChecked} payments ·{' '}
                  <strong className={recon.scan.discrepancyCount > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                    {recon.scan.discrepancyCount} discrepancies detected
                  </strong>
                </p>
              </div>
              <button
                onClick={runReconciliation}
                className="mt-4 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Run & Record Reconciliation Scan
              </button>
            </div>
          </div>

          {recon.scan.flaggedPayments.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <h3 className="text-xs font-bold uppercase text-amber-900">Flagged Payments Requiring Resolution</h3>
              <div className="mt-2 space-y-2">
                {recon.scan.flaggedPayments.map((fp) => (
                  <div key={fp.id} className="flex items-center justify-between rounded-xl bg-white p-3 text-xs">
                    <div>
                      <p className="font-semibold text-zinc-900">
                        {fp.restaurant_name} · #{fp.token_number} ({fmt(fp.amount_poisha)})
                      </p>
                      <p className="text-zinc-600">{fp.reconciliation_note}</p>
                    </div>
                    <button
                      onClick={() => resolvePayment(fp.id)}
                      className="rounded-lg bg-zinc-900 px-3 py-1.5 font-semibold text-white"
                    >
                      Mark Reconciled
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <h3 className="text-sm font-bold text-zinc-900">Recent Gateway Webhooks</h3>
              <div className="mt-3 max-h-64 space-y-2 overflow-y-auto text-xs">
                {recon.recentWebhooks.length === 0 ? (
                  <p className="text-zinc-400">No webhook events received yet.</p>
                ) : (
                  recon.recentWebhooks.map((wh) => (
                    <div key={wh.id} className="flex items-center justify-between rounded-xl border border-zinc-100 p-2.5">
                      <div className="min-w-0 pr-2">
                        <p className="truncate font-mono font-semibold text-zinc-900">{wh.external_event_id}</p>
                        <p className="text-zinc-500">{wh.restaurant_name || 'Platform'}</p>
                      </div>
                      <StatusBadge tone={wh.processing_status === 'processed' ? 'success' : 'danger'}>
                        {wh.processing_status}
                      </StatusBadge>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <h3 className="text-sm font-bold text-zinc-900">Reconciliation Run History</h3>
              <div className="mt-3 max-h-64 space-y-2 overflow-y-auto text-xs">
                {recon.runs.length === 0 ? (
                  <p className="text-zinc-400">No reconciliation scans recorded yet.</p>
                ) : (
                  recon.runs.map((run) => (
                    <div key={run.id} className="flex items-center justify-between rounded-xl border border-zinc-100 p-2.5">
                      <div>
                        <p className="font-semibold text-zinc-900">
                          Checked {run.total_checked} · {run.discrepancy_count} discrepancies
                        </p>
                        <p className="text-zinc-500">{run.run_by_email || 'Super Admin'}</p>
                      </div>
                      <span className="font-mono text-zinc-500">{new Date(run.created_at).toLocaleString()}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Transaction Detail Modal */}
      <Modal
        open={txDetailOpen}
        onClose={() => setTxDetailOpen(false)}
        title="Transaction Lifecycle Detail"
        maxWidth="max-w-2xl"
      >
        {!txDetail ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />
          </div>
        ) : (
          <pre className="max-h-[65vh] overflow-auto rounded-xl bg-zinc-950 p-4 font-mono text-xs text-zinc-100">
            {JSON.stringify(txDetail, null, 2)}
          </pre>
        )}
      </Modal>
    </div>
  );
}
