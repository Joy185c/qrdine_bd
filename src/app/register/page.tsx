'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { QrCode, Store, User, ArrowRight, CheckCircle2 } from 'lucide-react';

export default function RegisterPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'restaurant' | 'customer'>('restaurant');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [restaurantName, setRestaurantName] = useState('');
  const [city, setCity] = useState('Dhaka');
  const [address, setAddress] = useState('');
  const [planCode, setPlanCode] = useState<'starter' | 'growth' | 'pro'>('starter');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ slug?: string } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          fullName,
          email,
          phone,
          password,
          restaurantName: mode === 'restaurant' ? restaurantName : undefined,
          city: mode === 'restaurant' ? city : undefined,
          address: mode === 'restaurant' ? address : undefined,
          planCode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Registration failed');
        setLoading(false);
        return;
      }
      if (mode === 'customer') {
        router.push('/customer/orders');
        return;
      }
      setDone({ slug: data.slug });
      setLoading(false);
    } catch {
      setError('Network error. Please try again.');
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#FAF8F5] px-4 py-12 sm:px-6">
      <div className="mx-auto w-full max-w-lg">
        <Link href="/" className="mb-6 flex items-center justify-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C2410C] text-white">
            <QrCode className="h-5 w-5" />
          </div>
          <span className="text-xl font-bold tracking-tight text-zinc-900">QR Dine</span>
        </Link>

        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm sm:p-8">
          {done ? (
            <div className="text-center">
              <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
              <h1 className="mt-4 text-xl font-bold text-zinc-900">
                Restaurant Registered for Verification
              </h1>
              <p className="mt-2 text-sm text-zinc-600">
                Your workspace <span className="font-mono font-semibold">{done.slug}</span> has been
                created with a 14-day trial. Once approved by a Platform Super Admin, your public QR
                menu will go live immediately. You can configure your menu and tables right now.
              </p>
              <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
                <Link
                  href="/admin"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#C2410C] px-5 text-sm font-semibold text-white hover:bg-[#9A3412]"
                >
                  Open Restaurant Setup
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          ) : (
            <>
              <h1 className="text-xl font-bold text-zinc-900">Create your QR Dine account</h1>
              <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-zinc-100 p-1">
                <button
                  type="button"
                  onClick={() => setMode('restaurant')}
                  className={`flex h-10 items-center justify-center gap-2 rounded-lg text-sm font-semibold transition ${
                    mode === 'restaurant' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  <Store className="h-4 w-4" />
                  Restaurant Onboarding
                </button>
                <button
                  type="button"
                  onClick={() => setMode('customer')}
                  className={`flex h-10 items-center justify-center gap-2 rounded-lg text-sm font-semibold transition ${
                    mode === 'customer' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  <User className="h-4 w-4" />
                  Customer Account
                </button>
              </div>

              {error && (
                <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-sm font-medium text-zinc-700">Full Name</label>
                    <input
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Tariq Rahman"
                      className="mt-1 h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-zinc-700">Phone</label>
                    <input
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+8801711000000"
                      className="mt-1 h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-zinc-700">Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@restaurant.com"
                    className="mt-1 h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-zinc-700">Password (min 8 chars)</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm"
                  />
                </div>

                {mode === 'restaurant' && (
                  <>
                    <hr className="border-zinc-200" />
                    <div>
                      <label className="block text-sm font-medium text-zinc-700">Restaurant Name</label>
                      <input
                        required
                        value={restaurantName}
                        onChange={(e) => setRestaurantName(e.target.value)}
                        placeholder="Banani Bistro"
                        className="mt-1 h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm"
                      />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-sm font-medium text-zinc-700">City</label>
                        <input
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          className="mt-1 h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-zinc-700">Initial Plan (14d Trial)</label>
                        <select
                          value={planCode}
                          onChange={(e) => setPlanCode(e.target.value as 'starter' | 'growth' | 'pro')}
                          className="mt-1 h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 text-sm"
                        >
                          <option value="starter">Starter — ৳1,499/mo</option>
                          <option value="growth">Growth — ৳3,499/mo</option>
                          <option value="pro">Pro Enterprise — ৳6,999/mo</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-zinc-700">Street Address</label>
                      <input
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Road 11, Banani, Dhaka"
                        className="mt-1 h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm"
                      />
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#C2410C] px-4 text-sm font-semibold text-white transition hover:bg-[#9A3412] disabled:opacity-50"
                >
                  {loading ? 'Creating...' : mode === 'restaurant' ? 'Submit Onboarding Application' : 'Create Account'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>

              <p className="mt-5 text-center text-sm text-zinc-600">
                Already have an account?{' '}
                <Link href="/login" className="font-semibold text-[#C2410C] hover:underline">
                  Sign in
                </Link>
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
