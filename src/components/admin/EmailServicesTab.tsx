'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  Mail, ShieldCheck, Send, Server, CheckCircle2, AlertTriangle,
  Plus, RefreshCw, Loader2, Eye, Sparkles, Lock, Globe,
} from 'lucide-react';
import { StatusBadge } from '@/components/ui/Badge';

function fmtBdt(poisha: number | string) {
  return '৳' + (Number(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: 0 });
}

interface EmailOverviewData {
  settings: {
    service_mode: 'standard' | 'premium_managed' | 'premium_own_provider';
    sender_display_name: string | null;
    sender_address: string | null;
    custom_domain: string | null;
    reply_to_email: string | null;
    reply_to_verified: boolean;
    brand_accent_color: string | null;
    brand_logo_url: string | null;
  } | null;
  identity: {
    providerScope: 'central' | 'shop_owned';
    fromHeader: string;
    replyTo: string | null;
    shopName: string;
  };
  quota: {
    serviceMode: string;
    planCode: string;
    planName: string;
    allowCustomDomain: boolean;
    allowOwnProvider: boolean;
    allowMarketing: boolean;
    limits: {
      dailyTransactional: number;
      monthlyTransactional: number;
      dailyMarketing: number;
      monthlyMarketing: number;
    };
    usage: {
      todayTransactionalCentral: number;
      monthTransactionalCentral: number;
      todayMarketingCentral: number;
      monthMarketingCentral: number;
      todayTransactionalOwn: number;
      monthTransactionalOwn: number;
      todayMarketingOwn: number;
      monthMarketingOwn: number;
    };
    remaining: {
      dailyTransactional: number;
      monthlyTransactional: number;
      dailyMarketing: number;
      monthlyMarketing: number;
    };
  };
  subscription: {
    status: string;
    billing_cycle: string;
    current_period_end: string;
    plan_code: string;
    plan_name: string;
  } | null;
  domains: Array<{
    id: string;
    scope: string;
    domain: string;
    verification_status: string;
    dns_records: Array<{ type: string; name: string; value: string; status?: string }>;
  }>;
  stats: {
    sent: number;
    delivered: number;
    failed: number;
    queued: number;
    quotaDeferred: number;
    bounced: number;
    complained: number;
  };
  recentLogs: Array<{
    id: string;
    category: string;
    event_type: string;
    recipient_email: string;
    subject: string;
    provider: string;
    status: string;
    created_at: string;
  }>;
  plans: Array<{
    id: string;
    code: string;
    name: string;
    description: string;
    service_tier: string;
    monthly_price_poisha: number;
    yearly_price_poisha: number;
    daily_transactional_limit: number;
    monthly_transactional_limit: number;
    daily_marketing_limit: number;
    monthly_marketing_limit: number;
    allow_custom_domain: boolean;
    allow_own_provider: boolean;
    allow_marketing: boolean;
  }>;
}

interface ProviderRow {
  id: string;
  provider_type: 'resend' | 'smtp';
  display_label: string;
  sender_name: string;
  sender_address: string;
  sending_domain: string;
  verification_status: string;
  is_active: boolean;
  last_error: string | null;
  credentialsMasked: string;
}

interface CampaignRow {
  id: string;
  name: string;
  subject: string;
  eligible_count: number;
  status: string;
  sent_count: number;
  delivered_count: number;
  failed_count: number;
  created_at: string;
}

export function EmailServicesTab() {
  const [subTab, setSubTab] = useState<'services' | 'providers' | 'marketing'>('services');
  const [data, setData] = useState<EmailOverviewData | null>(null);
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [campaigns, setCampaigns] = useState<{
    allowMarketing: boolean;
    remainingMarketingDaily: number;
    remainingMarketingMonthly: number;
    eligibleRecipientCount: number;
    campaigns: CampaignRow[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Settings form
  const [replyTo, setReplyTo] = useState('');
  const [senderDisplay, setSenderDisplay] = useState('');
  const [customDomain, setCustomDomain] = useState('');
  const [senderAddr, setSenderAddr] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // BYOP form
  const [provType, setProvType] = useState<'resend' | 'smtp'>('resend');
  const [provLabel, setProvLabel] = useState('');
  const [provSenderName, setProvSenderName] = useState('');
  const [provSenderAddr, setProvSenderAddr] = useState('');
  const [provDomain, setProvDomain] = useState('');
  const [provApiKey, setProvApiKey] = useState('');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [testEmailTo, setTestEmailTo] = useState('');

  // Marketing campaign form
  const [campName, setCampName] = useState('');
  const [campSubject, setCampSubject] = useState('');
  const [campPreview, setCampPreview] = useState('');
  const [campHtml, setCampHtml] = useState('<p>We have a special dining offer for our valued guests this week!</p>');
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [sRes, pRes, cRes] = await Promise.all([
        fetch('/api/restaurant/email/settings'),
        fetch('/api/restaurant/email/providers'),
        fetch('/api/restaurant/email/campaigns'),
      ]);
      if (sRes.ok) {
        const sJson: EmailOverviewData = await sRes.json();
        setData(sJson);
        setReplyTo(sJson.settings?.reply_to_email ?? '');
        setSenderDisplay(sJson.settings?.sender_display_name ?? '');
        setCustomDomain(sJson.settings?.custom_domain ?? '');
        setSenderAddr(sJson.settings?.sender_address ?? '');
      }
      if (pRes.ok) {
        const pJson = await pRes.json();
        setProviders(pJson.providers ?? []);
      }
      if (cRes.ok) {
        setCampaigns(await cRes.json());
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (active) await loadAll();
    })();
    return () => {
      active = false;
    };
  }, [loadAll]);

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setMsg(null);
    try {
      const res = await fetch('/api/restaurant/email/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          replyToEmail: replyTo,
          senderDisplayName: senderDisplay || null,
          customDomain: data?.quota.allowCustomDomain ? customDomain || null : undefined,
          senderAddress: data?.quota.allowCustomDomain ? senderAddr || null : undefined,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'Failed to update settings');
      setMsg({ type: 'ok', text: 'Email settings saved.' });
      await loadAll();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Error saving settings' });
    } finally {
      setSavingSettings(false);
    }
  }

  async function requestUpgrade(planCode: string, billingCycle: 'monthly' | 'yearly') {
    setMsg(null);
    const res = await fetch('/api/restaurant/email/subscription', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'subscribe', planCode, billingCycle }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Subscription request failed' });
      return;
    }
    setMsg({
      type: 'ok',
      text: j.message || (j.activated ? 'Email plan activated.' : 'Invoice created; awaiting payment verification.'),
    });
    await loadAll();
  }

  async function saveProvider(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch('/api/restaurant/email/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_provider',
        providerType: provType,
        displayLabel: provLabel,
        senderName: provSenderName,
        senderAddress: provSenderAddr,
        sendingDomain: provDomain,
        apiKey: provType === 'resend' ? provApiKey : undefined,
        smtpHost: provType === 'smtp' ? smtpHost : undefined,
        smtpPort: provType === 'smtp' ? Number(smtpPort) : undefined,
        smtpUsername: provType === 'smtp' ? smtpUser : undefined,
        smtpPassword: provType === 'smtp' ? smtpPass : undefined,
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Failed to save provider' });
      return;
    }
    setProvApiKey('');
    setSmtpPass('');
    setMsg({ type: 'ok', text: 'Provider saved securely (encrypted at rest). Validate & send a test email next.' });
    await loadAll();
  }

  async function runProviderAction(action: 'validate_and_dns' | 'send_test' | 'activate' | 'deactivate', providerId: string) {
    setMsg(null);
    const res = await fetch('/api/restaurant/email/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        providerId,
        toEmail: action === 'send_test' ? testEmailTo : undefined,
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || `Action ${action} failed` });
      return;
    }
    setMsg({ type: 'ok', text: j.message || `Provider ${action} completed.` });
    await loadAll();
  }

  async function saveDraftCampaign(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const plain = campHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || campSubject;
    const res = await fetch('/api/restaurant/email/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_draft',
        name: campName,
        subject: campSubject,
        previewText: campPreview || undefined,
        bodyHtml: campHtml,
        bodyText: plain,
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Failed to save draft' });
      return;
    }
    setCampName('');
    setCampSubject('');
    setCampPreview('');
    setMsg({ type: 'ok', text: 'Campaign draft saved.' });
    await loadAll();
  }

  async function previewCampaign() {
    const plain = campHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || campSubject;
    const res = await fetch('/api/restaurant/email/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'preview',
        subject: campSubject || 'Preview Campaign',
        previewText: campPreview,
        bodyHtml: campHtml,
        bodyText: plain,
      }),
    });
    const j = await res.json();
    if (res.ok && j.preview?.html) {
      setPreviewHtml(j.preview.html);
    }
  }

  async function sendCampaign(campaignId: string, eligibleCount: number) {
    if (!window.confirm(`Send this marketing campaign to ${eligibleCount} verified opted-in customers?`)) return;
    setMsg(null);
    const res = await fetch('/api/restaurant/email/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send_campaign', campaignId, confirmed: true }),
    });
    const j = await res.json();
    if (!res.ok) {
      setMsg({ type: 'err', text: j.error || 'Campaign send failed' });
      return;
    }
    setMsg({ type: 'ok', text: `Campaign queued (${j.queuedCount} recipients).` });
    await loadAll();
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
          <h2 className="text-lg font-semibold text-zinc-900">Email Services &amp; Marketing</h2>
          <p className="text-xs text-zinc-500">
            Transactional payment &amp; seat-booking confirmations plus opt-in customer campaigns.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('services')}
            className={`min-h-[36px] rounded-xl px-3 text-xs font-semibold ${
              subTab === 'services' ? 'bg-[#0F766E] text-white' : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            Email Services
          </button>
          <button
            type="button"
            onClick={() => setSubTab('providers')}
            className={`min-h-[36px] rounded-xl px-3 text-xs font-semibold ${
              subTab === 'providers' ? 'bg-[#0F766E] text-white' : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            Own Provider (BYOP)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('marketing')}
            className={`min-h-[36px] rounded-xl px-3 text-xs font-semibold ${
              subTab === 'marketing' ? 'bg-[#0F766E] text-white' : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            Marketing Emails
          </button>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            msg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {msg.type === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      {subTab === 'services' && data && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-[11px] font-medium text-zinc-500">Service Mode &amp; Plan</div>
              <div className="mt-1 text-sm font-bold text-zinc-900">{data.quota.planName}</div>
              <div className="mt-1.5">
                <StatusBadge tone="info">{data.quota.serviceMode}</StatusBadge>
              </div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-[11px] font-medium text-zinc-500">Sender Identity</div>
              <div className="mt-1 truncate text-xs font-semibold text-zinc-900">{data.identity.fromHeader}</div>
              <div className="mt-1 text-[11px] text-zinc-500">
                Reply-To: {data.identity.replyTo || 'Not configured'}
              </div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-[11px] font-medium text-zinc-500">Transactional Remaining</div>
              <div className="mt-1 text-lg font-bold text-zinc-900">
                {data.quota.remaining.dailyTransactional} <span className="text-xs font-normal text-zinc-500">today</span>
              </div>
              <div className="text-[11px] text-zinc-500">
                {data.quota.remaining.monthlyTransactional} / {data.quota.limits.monthlyTransactional} monthly
              </div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-[11px] font-medium text-zinc-500">Delivery Health</div>
              <div className="mt-1 flex items-center gap-3 text-xs">
                <span className="font-semibold text-emerald-700">{data.stats.sent + data.stats.delivered} sent</span>
                <span className="text-amber-700">{data.stats.queued + data.stats.quotaDeferred} queued</span>
                <span className="text-red-600">{data.stats.failed + data.stats.bounced} failed</span>
              </div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <form onSubmit={saveSettings} className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <Mail className="h-4 w-4 text-[#0F766E]" /> Sender Branding &amp; Reply-To
              </h3>
              <div>
                <label className="block text-xs font-medium text-zinc-700">Reply-To Email</label>
                <input
                  type="email"
                  value={replyTo}
                  onChange={(e) => setReplyTo(e.target.value)}
                  placeholder="orders@yourrestaurant.com"
                  className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700">Sender Display Name</label>
                <input
                  type="text"
                  value={senderDisplay}
                  onChange={(e) => setSenderDisplay(e.target.value)}
                  placeholder={`${data.identity.shopName} via QRDine`}
                  className="mt-1 h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
                />
              </div>
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-700">Custom Domain (Premium)</span>
                  {!data.quota.allowCustomDomain && <Lock className="h-3.5 w-3.5 text-zinc-400" />}
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    disabled={!data.quota.allowCustomDomain}
                    value={customDomain}
                    onChange={(e) => setCustomDomain(e.target.value)}
                    placeholder="mail.yourshop.com"
                    className="h-9 rounded-lg border border-zinc-300 bg-white px-2.5 text-xs disabled:bg-zinc-100"
                  />
                  <input
                    type="email"
                    disabled={!data.quota.allowCustomDomain}
                    value={senderAddr}
                    onChange={(e) => setSenderAddr(e.target.value)}
                    placeholder="orders@mail.yourshop.com"
                    className="h-9 rounded-lg border border-zinc-300 bg-white px-2.5 text-xs disabled:bg-zinc-100"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingSettings}
                className="min-h-[38px] rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white hover:bg-[#0D655E]"
              >
                {savingSettings ? 'Saving...' : 'Save Email Settings'}
              </button>
            </form>

            <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <Sparkles className="h-4 w-4 text-[#0F766E]" /> Email Service Plans
              </h3>
              <div className="space-y-2.5">
                {data.plans.map((p) => {
                  const isCurrent = data.quota.planCode === p.code;
                  return (
                    <div
                      key={p.id}
                      className={`rounded-xl border p-3 ${isCurrent ? 'border-[#0F766E] bg-teal-50/40' : 'border-zinc-200'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-zinc-900">{p.name}</div>
                          <div className="text-[11px] text-zinc-500">
                            {p.daily_transactional_limit}/day tx · {p.daily_marketing_limit}/day mkt
                            {p.allow_own_provider ? ' · Own Provider' : ''}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-bold text-zinc-900">
                            {p.monthly_price_poisha === 0 ? 'Free' : `${fmtBdt(p.monthly_price_poisha)}/mo`}
                          </div>
                          {!isCurrent && (
                            <div className="mt-1 flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => requestUpgrade(p.code, 'monthly')}
                                className="rounded-lg bg-[#0F766E] px-2.5 py-1 text-[11px] font-semibold text-white"
                              >
                                Monthly
                              </button>
                              {p.yearly_price_poisha > 0 && (
                                <button
                                  type="button"
                                  onClick={() => requestUpgrade(p.code, 'yearly')}
                                  className="rounded-lg border border-zinc-300 px-2.5 py-1 text-[11px] font-semibold text-zinc-700"
                                >
                                  Yearly
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="mb-3 text-sm font-semibold text-zinc-900">Recent Email Delivery Logs</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-200 text-[11px] uppercase text-zinc-500">
                  <tr>
                    <th className="py-2 pr-3">Event</th>
                    <th className="py-2 pr-3">Recipient</th>
                    <th className="py-2 pr-3">Subject</th>
                    <th className="py-2 pr-3">Provider</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {data.recentLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-zinc-400">
                        No email delivery logs yet.
                      </td>
                    </tr>
                  ) : (
                    data.recentLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 pr-3 font-medium text-zinc-800">{log.event_type || log.category}</td>
                        <td className="py-2 pr-3 text-zinc-600">{log.recipient_email}</td>
                        <td className="py-2 pr-3 text-zinc-700">{log.subject}</td>
                        <td className="py-2 pr-3 text-zinc-500">{log.provider}</td>
                        <td className="py-2">
                          <StatusBadge
                            tone={log.status === 'delivered' || log.status === 'sent' ? 'success' : log.status === 'failed' || log.status === 'bounced' ? 'danger' : 'warning'}
                          >{log.status}</StatusBadge>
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

      {subTab === 'providers' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form onSubmit={saveProvider} className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
              <Server className="h-4 w-4 text-[#0F766E]" /> Connect Own Provider (BYOP)
            </h3>
            {!data?.quota.allowOwnProvider && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                Upgrade to <strong>Premium Own Provider (BYOP)</strong> in Email Services to connect Resend or SMTP.
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                value={provType}
                onChange={(e) => setProvType(e.target.value as 'resend' | 'smtp')}
                className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
              >
                <option value="resend">Resend API</option>
                <option value="smtp">Custom SMTP</option>
              </select>
              <input
                required
                placeholder="Label (e.g. Main Resend)"
                value={provLabel}
                onChange={(e) => setProvLabel(e.target.value)}
                className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                required
                placeholder="Sender Name"
                value={provSenderName}
                onChange={(e) => setProvSenderName(e.target.value)}
                className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
              />
              <input
                required
                type="email"
                placeholder="orders@yourdomain.com"
                value={provSenderAddr}
                onChange={(e) => setProvSenderAddr(e.target.value)}
                className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
              />
            </div>
            <input
              required
              placeholder="Sending Domain (e.g. yourdomain.com)"
              value={provDomain}
              onChange={(e) => setProvDomain(e.target.value)}
              className="h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
            />
            {provType === 'resend' ? (
              <input
                required
                type="password"
                placeholder="Resend API Key (re_...)"
                value={provApiKey}
                onChange={(e) => setProvApiKey(e.target.value)}
                className="h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
              />
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  required
                  placeholder="SMTP Host"
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
                />
                <input
                  required
                  type="number"
                  placeholder="Port (587)"
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(e.target.value)}
                  className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
                />
                <input
                  placeholder="SMTP Username"
                  value={smtpUser}
                  onChange={(e) => setSmtpUser(e.target.value)}
                  className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
                />
                <input
                  required
                  type="password"
                  placeholder="SMTP Password"
                  value={smtpPass}
                  onChange={(e) => setSmtpPass(e.target.value)}
                  className="h-10 rounded-xl border border-zinc-300 px-3 text-xs"
                />
              </div>
            )}
            <button
              type="submit"
              disabled={!data?.quota.allowOwnProvider}
              className="min-h-[38px] rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              Save Encrypted Provider
            </button>
          </form>

          <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
              <Globe className="h-4 w-4 text-[#0F766E]" /> Connected Providers &amp; Verification
            </h3>
            <input
              type="email"
              placeholder="Test recipient email (for Send Test Email)"
              value={testEmailTo}
              onChange={(e) => setTestEmailTo(e.target.value)}
              className="h-9 w-full rounded-xl border border-zinc-300 px-3 text-xs"
            />
            {providers.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">No shop-owned providers configured yet.</p>
            ) : (
              providers.map((p) => (
                <div key={p.id} className="space-y-2 rounded-xl border border-zinc-200 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-bold text-zinc-900">{p.display_label}</span>{' '}
                      <span className="text-zinc-500">({p.provider_type.toUpperCase()})</span>
                    </div>
                    <StatusBadge
                      tone={p.is_active ? 'success' : p.verification_status === 'failed' ? 'danger' : 'warning'}
                    >{p.is_active ? 'active' : p.verification_status}</StatusBadge>
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    {p.sender_name} &lt;{p.sender_address}&gt; · Secret: {p.credentialsMasked}
                  </div>
                  {p.last_error && <div className="text-[11px] text-red-600">{p.last_error}</div>}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => runProviderAction('validate_and_dns', p.id)}
                      className="rounded-lg border border-zinc-300 px-2.5 py-1 text-[11px] font-semibold text-zinc-700"
                    >
                      Validate &amp; DNS
                    </button>
                    <button
                      type="button"
                      disabled={!testEmailTo}
                      onClick={() => runProviderAction('send_test', p.id)}
                      className="rounded-lg border border-zinc-300 px-2.5 py-1 text-[11px] font-semibold text-zinc-700 disabled:opacity-40"
                    >
                      Send Test Email
                    </button>
                    {!p.is_active ? (
                      <button
                        type="button"
                        onClick={() => runProviderAction('activate', p.id)}
                        className="rounded-lg bg-[#0F766E] px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        Activate
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => runProviderAction('deactivate', p.id)}
                        className="rounded-lg bg-zinc-800 px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        Deactivate
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'marketing' && campaigns && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form onSubmit={saveDraftCampaign} className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <Plus className="h-4 w-4 text-[#0F766E]" /> Create Marketing Campaign
              </h3>
              <span className="text-[11px] text-zinc-500">
                Eligible opted-in verified: <strong>{campaigns.eligibleRecipientCount}</strong>
              </span>
            </div>
            {!campaigns.allowMarketing && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                Marketing campaigns require an active Premium Email plan.
              </div>
            )}
            <input
              required
              placeholder="Campaign Name (internal)"
              value={campName}
              onChange={(e) => setCampName(e.target.value)}
              className="h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <input
              required
              placeholder="Email Subject"
              value={campSubject}
              onChange={(e) => setCampSubject(e.target.value)}
              className="h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <input
              placeholder="Preview Text (optional)"
              value={campPreview}
              onChange={(e) => setCampPreview(e.target.value)}
              className="h-10 w-full rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <textarea
              required
              rows={5}
              value={campHtml}
              onChange={(e) => setCampHtml(e.target.value)}
              className="w-full rounded-xl border border-zinc-300 p-3 font-mono text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                className="min-h-[38px] rounded-xl bg-[#0F766E] px-4 text-xs font-semibold text-white"
              >
                Save Draft
              </button>
              <button
                type="button"
                onClick={previewCampaign}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-300 px-4 text-xs font-semibold text-zinc-700"
              >
                <Eye className="h-3.5 w-3.5" /> Preview
              </button>
            </div>
            {previewHtml && (
              <iframe
                title="Campaign Preview"
                srcDoc={previewHtml}
                className="h-72 w-full rounded-xl border border-zinc-200 bg-white"
              />
            )}
          </form>

          <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                <ShieldCheck className="h-4 w-4 text-[#0F766E]" /> Campaign History
              </h3>
              <span className="text-[11px] text-zinc-500">
                Quota left: {campaigns.remainingMarketingDaily}/day · {campaigns.remainingMarketingMonthly}/mo
              </span>
            </div>
            {campaigns.campaigns.length === 0 ? (
              <p className="py-8 text-center text-xs text-zinc-400">No marketing campaigns yet.</p>
            ) : (
              campaigns.campaigns.map((c) => (
                <div key={c.id} className="space-y-1.5 rounded-xl border border-zinc-200 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-zinc-900">{c.name}</span>
                    <StatusBadge
                      tone={c.status === 'completed' ? 'success' : c.status === 'failed' ? 'danger' : 'info'}
                    >{c.status}</StatusBadge>
                  </div>
                  <div className="text-zinc-600">{c.subject}</div>
                  <div className="flex items-center justify-between pt-1 text-[11px] text-zinc-500">
                    <span>
                      Eligible: {c.eligible_count} · Sent: {c.sent_count} · Delivered: {c.delivered_count}
                    </span>
                    {c.status === 'draft' && campaigns.allowMarketing && (
                      <button
                        type="button"
                        onClick={() => sendCampaign(c.id, campaigns.eligibleRecipientCount)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0F766E] px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        <Send className="h-3 w-3" /> Send Now
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
