'use client';

import React, { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CreditCard, ShieldCheck, CheckCircle2, XCircle, Loader2, ArrowLeft } from 'lucide-react';

function SandboxGatewayInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const tranId = sp.get('tranId') || '';
  const restaurantId = sp.get('restaurantId') || '';
  const amountPoisha = Number(sp.get('amount') || '0');
  const accessToken = sp.get('accessToken') || '';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function processPayment(outcome: 'VALID' | 'FAILED') {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/payments/sandbox-sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantId,
          tranId,
          amountPoisha,
          outcome,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || 'Payment verification failed');
        setLoading(false);
        return;
      }
      if (accessToken) {
        router.push(`/track/${encodeURIComponent(accessToken)}`);
      } else {
        router.push('/');
      }
    } catch {
      setError('Network error processing payment');
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <CreditCard className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-zinc-900">SSLCommerz Sandbox Checkout</h1>
              <p className="text-xs text-zinc-500">Server-Verified Payment Simulator</p>
            </div>
          </div>
          <ShieldCheck className="h-5 w-5 text-emerald-600" />
        </div>

        <div className="mt-6 rounded-xl border border-zinc-200 bg-zinc-50 p-4">
          <div className="flex justify-between text-xs text-zinc-500">
            <span>Transaction ID</span>
            <span className="font-mono text-zinc-800">{tranId || 'N/A'}</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between border-t border-zinc-200 pt-2">
            <span className="text-sm font-medium text-zinc-700">Payable Amount</span>
            <span className="font-mono text-2xl font-bold text-zinc-900">
              ৳{(amountPoisha / 100).toLocaleString('en-BD', { minimumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-zinc-500">
          In sandbox mode, confirming executes a real server-side HMAC verification and posts an immutable
          payment ledger entry before redirecting to your order token.
        </p>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
            {error}
          </div>
        )}

        <div className="mt-6 space-y-3">
          <button
            onClick={() => processPayment('VALID')}
            disabled={loading || !tranId || !restaurantId || amountPoisha <= 0}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Authorize & Complete Payment
          </button>

          <button
            onClick={() => processPayment('FAILED')}
            disabled={loading}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white px-4 text-sm font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
          >
            <XCircle className="h-4 w-4" />
            Cancel / Simulate Failed Payment
          </button>
        </div>

        {accessToken && (
          <Link
            href={`/track/${encodeURIComponent(accessToken)}`}
            className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Order Tracking
          </Link>
        )}
      </div>
    </div>
  );
}

export default function SandboxGatewayPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5]">
          <Loader2 className="h-8 w-8 animate-spin text-[#C2410C]" />
        </div>
      }
    >
      <SandboxGatewayInner />
    </Suspense>
  );
}
