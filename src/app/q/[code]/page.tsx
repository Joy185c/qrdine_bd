'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { QrCode, AlertTriangle } from 'lucide-react';

export default function QrResolverPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const [error, setError] = useState<{ title: string; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    async function resolveQr() {
      try {
        const res = await fetch(`/api/public/qr/${encodeURIComponent(params.code)}`);
        const data = await res.json();
        if (!active) return;

        if (!res.ok || !data.valid) {
          setError({
            title: data.restaurantName || 'QR Code Unavailable',
            message: data.message || 'This QR code is no longer active. Please ask restaurant staff.',
          });
          return;
        }

        const qs = new URLSearchParams();
        if (data.tableId) qs.set('tableId', data.tableId);
        if (data.tableNumber) qs.set('tableNumber', data.tableNumber);
        if (data.qrType) qs.set('qrType', data.qrType);
        router.replace(`/r/${data.restaurantSlug}?${qs.toString()}`);
      } catch {
        if (active) {
          setError({
            title: 'Connection Issue',
            message: 'Unable to verify QR code right now. Please check your connection and try again.',
          });
        }
      }
    }
    resolveQr();
    return () => {
      active = false;
    };
  }, [params.code, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] px-4">
      <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-sm">
        {error ? (
          <>
            <AlertTriangle className="mx-auto h-10 w-10 text-amber-600" />
            <h1 className="mt-3 text-lg font-semibold text-zinc-900">{error.title}</h1>
            <p className="mt-1.5 text-sm text-zinc-600">{error.message}</p>
            <Link
              href="/"
              className="mt-5 inline-flex h-11 items-center justify-center rounded-xl bg-zinc-900 px-5 text-sm font-semibold text-white"
            >
              Return Home
            </Link>
          </>
        ) : (
          <>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50 text-[#C2410C]">
              <QrCode className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-base font-semibold text-zinc-900">Opening Menu...</h1>
            <p className="mt-1 text-sm text-zinc-500">Verifying table session securely</p>
          </>
        )}
      </div>
    </div>
  );
}
