import Link from 'next/link';
import { ensureBootstrapped, rawQuery } from '@/lib/db';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';
import {
  QrCode,
  ChefHat,
  Store,
  ShieldCheck,
  ArrowRight,
  UtensilsCrossed,
  Clock,
  CreditCard,
} from 'lucide-react';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  await ensureBootstrapped();
  const { rows: restaurants } = await rawQuery<{
    id: string;
    slug: string;
    name: string;
    city: string | null;
    operational_status: string;
    onboarding_status: string;
  }>(
    `SELECT id, slug, name, city, operational_status, onboarding_status
     FROM restaurants
     WHERE onboarding_status = 'approved'
     ORDER BY created_at ASC
     LIMIT 6`
  );

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-zinc-900">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-[#FAF8F5]/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#C2410C] text-white">
              <QrCode className="h-5 w-5" />
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-zinc-900">QR Dine</span>
              <span className="ml-2 hidden rounded-md bg-zinc-200/70 px-1.5 py-0.5 text-[11px] font-medium text-zinc-700 sm:inline">
                SaaS v1.0
              </span>
            </div>
          </Link>
          <nav className="flex items-center gap-2 sm:gap-3">
            <Link
              href="/login"
              className="rounded-lg px-3 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-200/60 hover:text-zinc-900"
            >
              Sign In
            </Link>
            <Link
              href="/register"
              className="rounded-lg bg-[#C2410C] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#9A3412]"
            >
              Onboard Restaurant
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
        {/* Hero */}
        <section className="grid gap-10 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs font-medium text-zinc-700">
              <ShieldCheck className="h-3.5 w-3.5 text-[#C2410C]" />
              Multi-Tenant PostgreSQL RLS · SSLCommerz Ready · Real-Time KDS
            </div>
            <h1 className="mt-4 text-3xl font-bold tracking-tight text-zinc-900 sm:text-5xl sm:leading-[1.15]">
              Table QR ordering, kitchen display, and restaurant control in one platform.
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-zinc-600 sm:text-lg">
              Built for busy restaurants and cafés. Guests scan a table or counter QR code, browse
              custom-themed menus, and track live order tokens while staff coordinate seamlessly
              across POS, KDS, cash verification, and daily closing.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/q/qr-demo-t1"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#C2410C] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#9A3412]"
              >
                <QrCode className="h-4 w-4" />
                Scan Demo Table T1 QR
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/login"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-zinc-300 bg-white px-5 py-2.5 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50"
              >
                Open Staff / Admin Portal
              </Link>
            </div>
          </div>

          {/* Role Portals Card */}
          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-500">
                Platform Workspaces
              </h2>
              <div className="mt-4 space-y-3">
                <Link
                  href="/admin"
                  className="flex items-center justify-between rounded-xl border border-zinc-200 p-3.5 transition hover:border-orange-300 hover:bg-orange-50/40"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800">
                      <Store className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-zinc-900">Restaurant Admin & POS</div>
                      <div className="text-xs text-zinc-500">Menu, QR, Cash Closing, Analytics</div>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-zinc-400" />
                </Link>

                <Link
                  href="/kds"
                  className="flex items-center justify-between rounded-xl border border-zinc-200 p-3.5 transition hover:border-orange-300 hover:bg-orange-50/40"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800">
                      <ChefHat className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-zinc-900">Kitchen Display System (KDS)</div>
                      <div className="text-xs text-zinc-500">Live order queue, stations, ETA & pings</div>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-zinc-400" />
                </Link>

                <Link
                  href="/super-admin"
                  className="flex items-center justify-between rounded-xl border border-zinc-200 p-3.5 transition hover:border-orange-300 hover:bg-orange-50/40"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 text-zinc-800">
                      <ShieldCheck className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-zinc-900">Super Admin Console</div>
                      <div className="text-xs text-zinc-500">Tenants, Onboarding Queue, Plans, Audit</div>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-zinc-400" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Live Restaurants Directory */}
        <section className="mt-16">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-zinc-900">Live Restaurants on QR Dine</h2>
              <p className="mt-1 text-sm text-zinc-600">
                Try the customer QR ordering experience directly on an active tenant.
              </p>
            </div>
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {restaurants.map((rest) => (
              <div
                key={rest.id}
                className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-5 transition hover:border-zinc-300"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-semibold text-zinc-900">{rest.name}</h3>
                    <StatusBadge tone={orderStatusTone(rest.operational_status)}>
                      {rest.operational_status}
                    </StatusBadge>
                  </div>
                  <p className="mt-1 text-xs text-zinc-500">
                    {rest.city ?? 'Bangladesh'} · <span className="font-mono">/r/{rest.slug}</span>
                  </p>
                </div>

                <div className="mt-5 flex flex-wrap gap-2">
                  <Link
                    href={`/r/${rest.slug}`}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800"
                  >
                    <UtensilsCrossed className="h-3.5 w-3.5" />
                    Browse Menu
                  </Link>
                  {rest.slug === 'demo-bistro' && (
                    <Link
                      href="/q/qr-demo-counter"
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50"
                    >
                      Counter QR
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Core Capabilities Grid */}
        <section className="mt-16 grid gap-6 sm:grid-cols-3">
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <Clock className="h-5 w-5 text-[#C2410C]" />
            <h3 className="mt-3 text-sm font-semibold text-zinc-900">Real-Time Tokens & ETA</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-600">
              Sequential daily tokens, server-computed prep times with queue load, and live SSE status updates.
            </p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <CreditCard className="h-5 w-5 text-[#C2410C]" />
            <h3 className="mt-3 text-sm font-semibold text-zinc-900">Cash & Online Verification</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-600">
              Separate order and payment states. Counter cash verification, SSLCommerz webhooks, and locked daily closings.
            </p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <ShieldCheck className="h-5 w-5 text-[#C2410C]" />
            <h3 className="mt-3 text-sm font-semibold text-zinc-900">Defense-in-Depth Isolation</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-600">
              PostgreSQL Row-Level Security on every tenant table, server-side RBAC, TOTP 2FA, and full audit trails.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
