'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { QrCode, Lock, Mail, ArrowRight, ShieldAlert } from 'lucide-react';

const DEMO_ACCOUNTS = [
  { label: 'Super Admin', email: 'admin@qrdine.app', pass: 'Admin@123456', dest: '/super-admin' },
  { label: 'Restaurant Owner', email: 'owner@dhakaspice.app', pass: 'Owner@123456', dest: '/admin' },
  { label: 'Manager', email: 'manager@dhakaspice.app', pass: 'Staff@123456', dest: '/admin' },
  { label: 'Cashier (POS)', email: 'cashier@dhakaspice.app', pass: 'Staff@123456', dest: '/admin' },
  { label: 'Kitchen Staff (KDS)', email: 'kitchen@dhakaspice.app', pass: 'Staff@123456', dest: '/kds' },
  { label: 'Waiter', email: 'waiter@dhakaspice.app', pass: 'Staff@123456', dest: '/admin' },
  { label: 'Registered Customer', email: 'customer@qrdine.app', pass: 'Customer@123456', dest: '/customer/orders' },
];

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function submitLogin(loginEmail: string, loginPass: string, redirectHint?: string) {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail,
          password: loginPass,
          totpCode: needs2fa ? totpCode : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Sign in failed');
        setLoading(false);
        return;
      }
      if (data.requires2FA) {
        setNeeds2fa(true);
        setLoading(false);
        return;
      }

      if (redirectHint) {
        router.push(redirectHint);
      } else if (data.user?.isSuperAdmin) {
        router.push('/super-admin');
      } else if (data.user?.memberships?.length > 0) {
        const role = data.user.memberships[0].roleCode;
        router.push(role === 'kitchen' ? '/kds' : '/admin');
      } else {
        router.push('/customer/orders');
      }
      router.refresh();
    } catch {
      setError('Network error. Please retry.');
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#FAF8F5] px-4 py-12 sm:px-6">
      <div className="mx-auto w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center justify-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C2410C] text-white">
            <QrCode className="h-5 w-5" />
          </div>
          <span className="text-xl font-bold tracking-tight text-zinc-900">QR Dine</span>
        </Link>

        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm sm:p-8">
          <h1 className="text-xl font-bold text-zinc-900">Sign in to QR Dine</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Access your restaurant workspace, KDS, customer orders, or platform console.
          </p>

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form
            className="mt-6 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              submitLogin(email, password);
            }}
          >
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-zinc-700">
                Email address
              </label>
              <div className="relative mt-1">
                <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-zinc-400" />
                <input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@dhakaspice.app"
                  className="h-11 w-full rounded-xl border border-zinc-300 bg-white pl-10 pr-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#C2410C] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="password" className="block text-sm font-medium text-zinc-700">
                  Password
                </label>
                <Link href="/forgot-password" className="text-xs text-[#C2410C] hover:text-[#9A3412] hover:underline">
                  Forgot password?
                </Link>
              </div>
              <div className="relative mt-1">
                <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-zinc-400" />
                <input
                  id="password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="h-11 w-full rounded-xl border border-zinc-300 bg-white pl-10 pr-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#C2410C] focus:outline-none"
                />
              </div>
            </div>

            {needs2fa && (
              <div>
                <label htmlFor="totp" className="block text-sm font-medium text-zinc-700">
                  2FA Authenticator Code
                </label>
                <input
                  id="totp"
                  type="text"
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                  className="mt-1 h-11 w-full rounded-xl border border-zinc-300 px-3 font-mono text-sm tracking-widest"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#C2410C] px-4 text-sm font-semibold text-white transition hover:bg-[#9A3412] disabled:opacity-50"
            >
              {loading ? 'Signing in...' : 'Sign In'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <p className="mt-5 text-center text-sm text-zinc-600">
            New restaurant or customer?{' '}
            <Link href="/register" className="font-semibold text-[#C2410C] hover:underline">
              Create account
            </Link>
          </p>
        </div>

        {/* Non-production quick role switcher for testing */}
        {process.env.NODE_ENV !== 'production' && (
          <div className="mt-6 rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Demo Sandbox Quick Login
              </span>
              <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                Dev Only
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword(acc.pass);
                    submitLogin(acc.email, acc.pass, acc.dest);
                  }}
                  className="rounded-lg border border-zinc-200 px-2.5 py-2 text-left text-xs font-medium text-zinc-700 transition hover:border-orange-300 hover:bg-orange-50/50"
                >
                  <div className="font-semibold text-zinc-900">{acc.label}</div>
                  <div className="truncate text-[11px] text-zinc-500">{acc.email}</div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
