import React from 'react';
import Link from 'next/link';
import { Wrench, Clock, ShieldCheck } from 'lucide-react';
import { getPublicMaintenanceState } from '@/lib/platform-config';

export const dynamic = 'force-dynamic';

export default async function MaintenancePage() {
  const state = await getPublicMaintenanceState();

  return (
    <main className="flex min-h-screen items-center justify-center bg-stone-50 px-4 py-12 text-zinc-900">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
            <Wrench className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
              {state.maintenance_mode ? 'Scheduled Maintenance' : 'Platform Operational'}
            </p>
            <h1 className="text-xl font-bold text-zinc-900">QR Dine Service Notice</h1>
          </div>
        </div>

        <p className="mt-5 text-sm leading-relaxed text-zinc-700">
          {state.maintenance_mode
            ? state.maintenance_message
            : 'Platform maintenance is not currently active. You may return to the main portal.'}
        </p>

        {state.maintenance_scheduled_end && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-zinc-200 bg-stone-50 px-4 py-3 text-xs text-zinc-600">
            <Clock className="h-4 w-4 text-teal-700" />
            <span>
              Expected completion: <strong>{new Date(state.maintenance_scheduled_end).toLocaleString()}</strong>
            </span>
          </div>
        )}

        {state.emergency_notice && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            {state.emergency_notice}
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-5 text-xs text-zinc-500">
          <Link
            href="/"
            className="rounded-lg border border-zinc-200 px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-50"
          >
            Return Home
          </Link>
          <Link
            href="/super-admin"
            className="inline-flex items-center gap-1.5 font-medium text-teal-700 hover:text-teal-800"
          >
            <ShieldCheck className="h-4 w-4" />
            Super Admin Access
          </Link>
        </div>
      </div>
    </main>
  );
}
