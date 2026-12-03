'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  Mail, Server, ShieldCheck, RefreshCw, Play, Loader2, CheckCircle2, AlertTriangle, Globe,
} from 'lucide-react';
import { StatusBadge } from '@/components/ui/Badge';

function fmtBdt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

interface SuperEmailData {
  overview: {
    total: number;
    transactional: number;
    marketing: number;
    queued: number;
    quotaDeferred: number;
    sent: number;
    delivered: number;
    failed: number;
    bounced: number;
    complained: number;
    deadLetter: number;
  };
  platformConfig: {
    central_provider: 'resend' | 'smtp' | 'disabled';
    hasCentralApiKey: boolean;
    centralApiKeyMasked: string;
    central_domain: string;
    central_sender_address: string;
    central_domain_status: string;
    central_dns_records: Array<{ type: string; name: string; value: string; status?: string }>;
    global_daily_limit: number;
    global_monthly_limit: number;
    reserved_transactional_pct: number;
    marketing_daily_limit: number;
    usage_alert_threshold_pct: number;
    provider_health_status: string;
  } | null;
  plans: Array<{
    id: string;
    code: string;
    name: string;
    service_tier: string;
    monthly_price_poisha: number;
    yearly_price_poisha: number;
    daily_transactional_limit: number;
    monthly_transactional_limit: number;
    daily_marketing_limit: number;
    monthly_marketing_limit: number;
    is_active: boolean;
  }>;
  tenantProviders: Array<{
    id: string;
    restaurant_name: string;
    provider_type: string;
    display_label: string;
    sender_address: string;
    sending_domain: string;
    verification_status: string;
    is_active: boolean;
  }>;
  domains: Array<{
    id: string;
    restaurant_name: string | null;
    scope: string;
    domain: string;
    verification_status: string;
  }>;
  jobs: Array<{
    id: string;
    restaurant_name: string;
    category: string;
    event_type: string;
    provider_scope: string;
    recipient_email: string;
    subject: string;
    status: string;
    attempts: number;
    last_error: string | null;
    created_at: string;
  }>;
}

export function EmailCenterTab() {
  const [subTab, setSubTab] = useState<'overview' | 'platform' | 'tenants' | 'plans' | 'logs'>('overview');
  const [data, setData] = useState<SuperEmailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('');
  const [searchQ, setSearchQ] = useState('');

  // Platform config form
  const [provider, setProvider] = useState<'resend' | 'smtp' | 'disabled'>('resend');
  const [apiKey, setApiKey] = useState('');
  const [domain, setDomain] = useState('notify.qrdine.com');
  const [senderAddr, setSenderAddr] = useState('orders@notify.qrdine.com');
  const [dailyLim, setDailyLim] = useState('10000');
  const [monthlyLim, setMonthlyLim] = useState('250000');
  const [reservedPct, setReservedPct] = useState('70');
  const [mktDaily, setMktDaily] = useState('3000');
  const [alertPct, setAlertPct] = useState('80');

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (searchQ) qs.set('q', searchQ);
      const res = await fetch(`/api/super-admin/email?${qs.toString()}`);
      if (res.ok) {
        const j: SuperEmailData = await res.json();
        setData(j);
        if (j.platformConfig) {
          setProvider(j.platformConfig.central_provider);
          setDomain(j.platformConfig.central_domain);
          setSenderAddr(j.platformConfig.central_sender_address);
          setDailyLim(String(j.platformConfig.global_daily_limit));
          setMonthlyLim(String(j.platformConfig.global_monthly_limit));
          setReservedPct(String(j.platformConfig.reserved_transactional_pct));
          setMktDaily(String(j.platformConfig.marketing_daily_limit));
          setAlertPct(String(j.platformConfig.usage_alert_threshold_pct));
        }
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter, searchQ]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (active) await load();
    })();
    return () => {
      active = false;
    };
  }, [load]);

  async function runAction(payload: Record<string, unknown>) {
    setMsg(null);
    const res = await fetch('/api/super-admin/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Action failed' });
      return;
    }
    setMsg({ type: 'ok', text: j.message || 'Done.' });
    await load();
  }

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-[#0F766E]" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-zinc-900">Super Admin Email Center</h2>
          <p className="text-xs text-zinc-500">
            Central Resend infrastructure, global quotas, shop-owned providers, domains, plans, and queue/DLQ.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(['overview', 'platform', 'tenants', 'plans', 'logs'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setSubTab(t)}
              className={`min-h-[36px] rounded-xl px-3 text-xs font-semibold capitalize ${
                subTab === t ? 'bg-[#0F766E] text-white' : 'border border-zinc-200 bg-white text-zinc-700'
              }`}
            >
              {t === 'tenants' ? 'BYOP & Domains' : t}
            </button>
          ))}
          <button
            type="button"
            onClick={() => runAction({ action: 'drain_queue' })}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-zinc-900 px-3 text-xs font-semibold text-white"
          >
            <Play className="h-3.5 w-3.5" /> Process Queue
          </button>
          <button
            type="button"
            onClick={load}
            className="inline-flex min-h-[36px] items-center rounded-xl border border-zinc-200 bg-white px-3 text-xs text-zinc-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            msg.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {msg.type === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      {subTab === 'overview' && data && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="text-[11px] font-medium text-zinc-500">Total Emails</div>
            <div className="mt-1 text-2xl font-bold text-zinc-900">{data.overview.total}</div>
            <div className="text-[11px] text-zinc-500">
              {data.overview.transactional} tx · {data.overview.marketing} marketing
            </div>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="text-[11px] font-medium text-zinc-500">Sent &amp; Delivered</div>
            <div className="mt-1 text-2xl font-bold text-emerald-700">{data.overview.sent + data.overview.delivered}</div>
            <div className="text-[11px] text-zinc-500">{data.overview.delivered} webhook-confirmed</div>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="text-[11px] font-medium text-zinc-500">Queue &amp; Deferred</div>
            <div className="mt-1 text-2xl font-bold text-amber-700">{data.overview.queued + data.overview.quotaDeferred}</div>
            <div className="text-[11px] text-zinc-500">{data.overview.quotaDeferred} quota-deferred</div>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="text-[11px] font-medium text-zinc-500">Failures / DLQ</div>
            <div className="mt-1 text-2xl font-bold text-red-600">
              {data.overview.deadLetter + data.overview.bounced + data.overview.complained}
            </div>
            <div className="text-[11px] text-zinc-500">
              {data.overview.deadLetter} DLQ · {data.overview.bounced} bounced
            </div>
          </div>
        </div>
      )}

      {subTab === 'platform' && data?.platformConfig && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runAction({
                action: 'update_platform_config',
                centralProvider: provider,
                centralApiKey: apiKey || undefined,
                centralDomain: domain,
                centralSenderAddress: senderAddr,
                globalDailyLimit: Number(dailyLim),
                globalMonthlyLimit: Number(monthlyLim),
                reservedTransactionalPct: Number(reservedPct),
                marketingDailyLimit: Number(mktDaily),
                usageAlertThresholdPct: Number(alertPct),
              });
              setApiKey('');
            }}
            className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5"
          >
            <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
              <Mail className="h-4 w-4 text-[#0F766E]" /> Central Provider &amp; Global Quotas
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as 'resend' | 'smtp' | 'disabled')}
                className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
              >
                <option value="resend">Resend (Central)</option>
                <option value="smtp">SMTP Fallback</option>
                <option value="disabled">Disabled</option>
              </select>
              <input
                type="password"
                placeholder={data.platformConfig.hasCentralApiKey ? 'Encrypted key saved (enter to rotate)' : 'Central Resend API Key'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="notify.qrdine.com"
                className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
              />
              <input
                value={senderAddr}
                onChange={(e) => setSenderAddr(e.target.value)}
                placeholder="orders@notify.qrdine.com"
                className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <div>
                <label className="text-[11px] text-zinc-500">Global Daily Limit</label>
                <input type="number" value={dailyLim} onChange={(e) => setDailyLim(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
              </div>
              <div>
                <label className="text-[11px] text-zinc-500">Global Monthly Limit</label>
                <input type="number" value={monthlyLim} onChange={(e) => setMonthlyLim(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
              </div>
              <div>
                <label className="text-[11px] text-zinc-500">Reserved Tx (%)</label>
                <input type="number" value={reservedPct} onChange={(e) => setReservedPct(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label className="text-[11px] text-zinc-500">Marketing Daily Cap</label>
                <input type="number" value={mktDaily} onChange={(e) => setMktDaily(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
              </div>
              <div>
                <label className="text-[11px] text-zinc-500">Alert Threshold (%)</label>
                <input type="number" value={alertPct} onChange={(e) => setAlertPct(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-zinc-300 px-2.5 text-xs" />
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <button type="submit" className="min-h-[38px] rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white">
                Save Platform Config
              </button>
              <button
                type="button"
                onClick={() => runAction({ action: 'test_central_connection' })}
                className="min-h-[38px] rounded-xl border border-zinc-300 px-4 text-xs font-semibold text-zinc-700"
              >
                Test Connection &amp; DNS
              </button>
            </div>
          </form>

          <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <Globe className="h-4 w-4 text-[#0F766E]" /> Central Domain Status
              </h3>
              <StatusBadge
                tone={data.platformConfig.central_domain_status === 'verified' ? 'success' : 'warning'}
              >{data.platformConfig.central_domain_status}</StatusBadge>
            </div>
            <p className="text-xs text-zinc-500">
              Health: <strong>{data.platformConfig.provider_health_status}</strong>
            </p>
            <div className="space-y-2 text-[11px]">
              {(data.platformConfig.central_dns_records ?? []).map((r, i) => (
                <div key={i} className="rounded-lg border border-zinc-200 bg-zinc-50 p-2">
                  <div className="font-semibold text-zinc-800">{r.type} · {r.name}</div>
                  <div className="break-all font-mono text-zinc-600">{r.value}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'tenants' && data && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
              <Server className="h-4 w-4 text-[#0F766E]" /> Shop-Owned Providers (BYOP)
            </h3>
            {data.tenantProviders.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">No shop-owned providers registered.</p>
            ) : (
              data.tenantProviders.map((tp) => (
                <div key={tp.id} className="flex items-center justify-between rounded-xl border border-zinc-200 p-3 text-xs">
                  <div>
                    <div className="font-bold text-zinc-900">{tp.restaurant_name} · {tp.display_label}</div>
                    <div className="text-[11px] text-zinc-500">{tp.provider_type.toUpperCase()} · {tp.sender_address}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge tone={tp.verification_status === 'verified' ? 'success' : 'warning'}>{tp.verification_status}</StatusBadge>
                    <button
                      type="button"
                      onClick={() => runAction({ action: 'toggle_tenant_provider', providerId: tp.id, isActive: !tp.is_active })}
                      className="rounded-lg border border-zinc-300 px-2.5 py-1 text-[11px] font-semibold"
                    >
                      {tp.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
              <ShieldCheck className="h-4 w-4 text-[#0F766E]" /> Domain Verification Records
            </h3>
            {data.domains.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">No custom domains pending verification.</p>
            ) : (
              data.domains.map((d) => (
                <div key={d.id} className="flex items-center justify-between rounded-xl border border-zinc-200 p-3 text-xs">
                  <div>
                    <div className="font-bold text-zinc-900">{d.domain}</div>
                    <div className="text-[11px] text-zinc-500">{d.restaurant_name || 'Platform'} · {d.scope}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge tone={d.verification_status === 'verified' ? 'success' : 'warning'}>{d.verification_status}</StatusBadge>
                    {d.verification_status !== 'verified' && (
                      <button
                        type="button"
                        onClick={() => runAction({ action: 'verify_domain', domainId: d.id, status: 'verified' })}
                        className="rounded-lg bg-[#0F766E] px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        Verify
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'plans' && data && (
        <div className="grid gap-4 md:grid-cols-3">
          {data.plans.map((p) => (
            <div key={p.id} className="space-y-2 rounded-2xl border border-zinc-200 bg-white p-5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-zinc-900">{p.name}</span>
                <StatusBadge tone="info">{p.service_tier}</StatusBadge>
              </div>
              <div className="text-sm font-bold text-[#0F766E]">
                {fmtBdt(p.monthly_price_poisha)}/mo · {fmtBdt(p.yearly_price_poisha)}/yr
              </div>
              <div className="text-[11px] text-zinc-500">
                Tx: {p.daily_transactional_limit}/day ({p.monthly_transactional_limit}/mo)
                <br />
                Mkt: {p.daily_marketing_limit}/day ({p.monthly_marketing_limit}/mo)
              </div>
            </div>
          ))}
        </div>
      )}

      {subTab === 'logs' && data && (
        <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
          <div className="flex flex-wrap gap-2">
            <input
              placeholder="Search recipient, subject, or shop..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              className="h-9 min-w-[220px] rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="queued">Queued</option>
              <option value="quota_deferred">Quota Deferred</option>
              <option value="sent">Sent</option>
              <option value="delivered">Delivered</option>
              <option value="failed">Failed</option>
              <option value="bounced">Bounced</option>
              <option value="complained">Complained</option>
              <option value="dead_letter">Dead Letter</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-200 text-[11px] uppercase text-zinc-500">
                <tr>
                  <th className="py-2 pr-3">Shop</th>
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Recipient</th>
                  <th className="py-2 pr-3">Scope</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {data.jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="py-2 pr-3 font-medium text-zinc-900">{j.restaurant_name}</td>
                    <td className="py-2 pr-3 text-zinc-600">{j.event_type}</td>
                    <td className="py-2 pr-3 text-zinc-600">{j.recipient_email}</td>
                    <td className="py-2 pr-3 text-zinc-500">{j.provider_scope}</td>
                    <td className="py-2 pr-3">
                      <StatusBadge
                        tone={j.status === 'delivered' || j.status === 'sent' ? 'success' : j.status === 'dead_letter' || j.status === 'bounced' ? 'danger' : 'warning'}
                      >{j.status}</StatusBadge>
                    </td>
                    <td className="py-2">
                      {(j.status === 'dead_letter' || j.status === 'quota_deferred' || j.status === 'failed') && (
                        <button
                          type="button"
                          onClick={() => runAction({ action: 'retry_job', jobId: j.id })}
                          className="rounded-lg border border-zinc-300 px-2 py-1 text-[11px] font-semibold"
                        >
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
