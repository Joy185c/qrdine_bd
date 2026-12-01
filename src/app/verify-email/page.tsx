'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { QrCode, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>(token ? 'loading' : 'error');
  const [message, setMessage] = useState(
    token ? 'Verifying your email address...' : 'Missing verification token in the link.'
  );

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setStatus('error');
          setMessage(data.error || 'Verification failed.');
        } else {
          setStatus('success');
          setMessage(data.message || 'Your email address is verified.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('error');
          setMessage('Network error while verifying your email.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="text-center">
      {status === 'loading' && (
        <>
          <Loader2 className="mx-auto mb-4 h-8 w-8 animate-spin text-[#C2410C]" aria-hidden="true" />
          <h1 className="text-xl font-bold text-zinc-900">Verifying email</h1>
          <p className="mt-2 text-sm text-zinc-500">{message}</p>
        </>
      )}
      {status === 'success' && (
        <>
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50">
            <CheckCircle2 className="h-6 w-6 text-emerald-600" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-zinc-900">Email verified</h1>
          <p className="mt-2 text-sm text-zinc-500">{message}</p>
          <Link
            href="/login"
            className="mt-6 inline-flex h-11 items-center justify-center rounded-xl bg-[#C2410C] px-6 text-sm font-semibold text-white hover:bg-[#9A3412]"
          >
            Continue to Sign In
          </Link>
        </>
      )}
      {status === 'error' && (
        <>
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-rose-50">
            <AlertTriangle className="h-6 w-6 text-rose-600" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-zinc-900">Verification failed</h1>
          <p className="mt-2 text-sm text-rose-700">{message}</p>
          <Link
            href="/login"
            className="mt-6 inline-block text-sm font-semibold text-[#C2410C] hover:underline"
          >
            Back to Sign In
          </Link>
        </>
      )}
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#FAF8F5] px-4 py-12 sm:px-6">
      <div className="mx-auto w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center justify-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C2410C] text-white">
            <QrCode className="h-5 w-5" aria-hidden="true" />
          </div>
          <span className="text-xl font-bold tracking-tight text-zinc-900">QR Dine</span>
        </Link>
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm sm:p-8">
          <Suspense fallback={<div className="text-sm text-zinc-500">Loading...</div>}>
            <VerifyEmailContent />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
