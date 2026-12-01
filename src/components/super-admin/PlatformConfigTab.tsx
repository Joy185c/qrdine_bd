'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Settings, Sliders, ToggleLeft, ToggleRight, Plug, Mail, Wrench, History,
  RefreshCw, CheckCircle2, AlertTriangle, ShieldAlert, Upload, Send, Eye, Lock,
} from 'lucide-react';
import { StatusBadge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';

type SubSection =
  | 'overview'
  | 'general'
  | 'features'
  | 'defaults'
  | 'integrations'
  | 'notifications'
  | 'maintenance'
  | 'history';

interface PlatformSettings {
  platform_name: string;
  platform_display_name: string;
  platform_logo_url: string | null;
  support_email: string;
  support_phone: string | null;
  default_timezone: string;
  default_locale: string;
  default_currency: string;
  date_format: string;
  time_format: string;
  platform_description: string;
  public_website_url: string;
  default_operational_status: 'open' | 'busy' | 'paused';
  default_trial_days: number;
  default_branch_limit: number;
  default_staff_limit: number;
  default_storage_mb: number;
  default_menu_items_limit: number;
  default_monthly_order_limit: number;
  max_upload_size_mb: number;
  session_ttl_hours: number;
  api_rate_limit_per_min: number;
  support_access_default_hours: number;
  email_enabled: boolean;
  email_provider: 'auto' | 'resend' | 'smtp' | 'disabled';
  email_sender_name: string;
  email_sender_address: string;
  email_reply_to: string | null;
  notify_on_new_order: boolean;
  notify_on_order_ready: boolean;
  notify_on_subscription_events: boolean;
  sms_enabled: boolean;
  sms_provider: 'none' | 'sslwireless' | 'twilio';
  maintenance_mode: boolean;
  maintenance_message: string;
  maintenance_reason: string | null;
  maintenance_started_at: string | null;
  maintenance_scheduled_end: string | null;
  emergency_notice: string | null;
  read_only_mode: boolean;
  updated_by_email?: string | null;
  updated_at: string;
}

interface FeatureFlag {
  code: string;
  name: string;
  description: string;
  category: string;
  is_enabled: boolean;
  is_critical: boolean;
  dependencies: string[];
  updated_at: string;
  updated_by_email?: string | null;
}

interface IntegrationItem {
  code: string;
  name: string;
  provider: string;
  category: string;
  is_enabled: boolean;
  mode: string;
  configuration_status: 'configured' | 'partial' | 'missing';
  credential_source: 'environment_managed' | 'database_managed' | 'none';
  masked_credentials: Record<string, string | null>;
  required_fields: string[];
  last_checked_at: string | null;
  last_check_status: 'verified' | 'failed' | 'unverified';
  last_error: string | null;
  supports_test: boolean;
}

interface HistoryRow {
  id: string;
  actor_email: string | null;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  reason: string | null;
  before_data: unknown;
  after_data: unknown;
  ip_address: string | null;
  created_at: string;
}

export function PlatformConfigPanel() {
  const [section, setSection] = useState<SubSection>('overview');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [generalForm, setGeneralForm] = useState<Partial<PlatformSettings>>({});
  const [defaultsForm, setDefaultsForm] = useState<Partial<PlatformSettings>>({});
  const [notifForm, setNotifForm] = useState<Partial<PlatformSettings>>({});
  const [maintForm, setMaintForm] = useState({
    maintenance_mode: false,
    maintenance_message: '',
    maintenance_reason: '',
    maintenance_scheduled_end: '',
    emergency_notice: '',
    read_only_mode: false,
  });

  const [features, setFeatures] = useState<FeatureFlag[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [emailProviderStatus, setEmailProviderStatus] = useState<{ configured: boolean; provider: string }>({
    configured: false,
    provider: 'unconfigured',
  });

  const [testEmailTo, setTestEmailTo] = useState('');
  const [checkingCode, setCheckingCode] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // Confirm modals
  const [confirmMaintOpen, setConfirmMaintOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState<'reset_general' | 'reset_defaults' | null>(null);
  const [pendingFeatureToggle, setPendingFeatureToggle] = useState<FeatureFlag | null>(null);

  // History state
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyAdmins, setHistoryAdmins] = useState<Array<{ id: string; email: string }>>([]);
  const [histCat, setHistCat] = useState('');
  const [histAdmin, setHistAdmin] = useState('');
  const [histPage, setHistPage] = useState(1);
  const [histTotalPages, setHistTotalPages] = useState(1);
  const [selectedHistory, setSelectedHistory] = useState<HistoryRow | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await fetch('/api/super-admin/config/settings');
      if (!res.ok) throw new Error('Failed to load platform configuration');
      const data = await res.json();
      const s = data.settings as PlatformSettings;
      setSettings(s);
      setGeneralForm({
        platform_name: s.platform_name,
        platform_display_name: s.platform_display_name,
        platform_logo_url: s.platform_logo_url ?? '',
        support_email: s.support_email,
        support_phone: s.support_phone ?? '',
        default_timezone: s.default_timezone,
        default_locale: s.default_locale,
        default_currency: s.default_currency,
        date_format: s.date_format,
        time_format: s.time_format,
        platform_description: s.platform_description,
        public_website_url: s.public_website_url,
        default_operational_status: s.default_operational_status,
      });
      setDefaultsForm({
        default_trial_days: s.default_trial_days,
        default_branch_limit: s.default_branch_limit,
        default_staff_limit: s.default_staff_limit,
        default_storage_mb: s.default_storage_mb,
        default_menu_items_limit: s.default_menu_items_limit,
        default_monthly_order_limit: s.default_monthly_order_limit,
        max_upload_size_mb: s.max_upload_size_mb,
        session_ttl_hours: s.session_ttl_hours,
        api_rate_limit_per_min: s.api_rate_limit_per_min,
        support_access_default_hours: s.support_access_default_hours,
      });
      setNotifForm({
        email_enabled: s.email_enabled,
        email_provider: s.email_provider,
        email_sender_name: s.email_sender_name,
        email_sender_address: s.email_sender_address,
        email_reply_to: s.email_reply_to ?? '',
        notify_on_new_order: s.notify_on_new_order,
        notify_on_order_ready: s.notify_on_order_ready,
        notify_on_subscription_events: s.notify_on_subscription_events,
        sms_enabled: s.sms_enabled,
        sms_provider: s.sms_provider,
      });
      setMaintForm({
        maintenance_mode: s.maintenance_mode,
        maintenance_message: s.maintenance_message,
        maintenance_reason: s.maintenance_reason ?? '',
        maintenance_scheduled_end: s.maintenance_scheduled_end
          ? s.maintenance_scheduled_end.slice(0, 16)
          : '',
        emergency_notice: s.emergency_notice ?? '',
        read_only_mode: s.read_only_mode,
      });
      setFeatures(data.features ?? []);
      setIntegrations(data.integrations ?? []);
      setEmailProviderStatus(data.emailProviderStatus ?? { configured: false, provider: 'unconfigured' });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load configuration');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    const params = new URLSearchParams({ page: String(histPage), limit: '20' });
    if (histCat) params.set('category', histCat);
    if (histAdmin) params.set('adminId', histAdmin);
    const res = await fetch(`/api/super-admin/config/history?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setHistory(data.history ?? []);
      setHistoryAdmins(data.admins ?? []);
      setHistTotalPages(data.pagination?.totalPages ?? 1);
    }
  }, [histPage, histCat, histAdmin]);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadConfig();
    }, 0);
    return () => clearTimeout(id);
  }, [loadConfig]);

  useEffect(() => {
    if (section !== 'history') return;
    const id = setTimeout(() => {
      void loadHistory();
    }, 0);
    return () => clearTimeout(id);
  }, [section, loadHistory]);

  async function saveSection(
    sec: 'general' | 'defaults' | 'notifications',
    payload: Record<string, unknown>
  ) {
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/super-admin/config/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ section: sec, data: payload }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save settings');
      setMsg(`Saved ${sec} settings.`);
      await loadConfig();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  }

  async function executeReset(sec: 'reset_general' | 'reset_defaults') {
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/super-admin/config/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ section: sec, confirm: true, reason: `Admin triggered ${sec}` }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset failed');
      setConfirmReset(null);
      setMsg('Settings reset to platform defaults.');
      await loadConfig();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Reset failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleLogoUpload(file: File | undefined) {
    if (!file) return;
    setUploadingLogo(true);
    setMsg('');
    setErr('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/super-admin/config/logo', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Logo upload failed');
      setMsg(`Platform logo uploaded (${data.storage}).`);
      await loadConfig();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Logo upload failed');
    } finally {
      setUploadingLogo(false);
    }
  }

  async function toggleFeature(flag: FeatureFlag, nextEnabled: boolean) {
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/super-admin/config/features', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: flag.code, is_enabled: nextEnabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update module');
      setFeatures(data.features ?? []);
      setPendingFeatureToggle(null);
      setMsg(`${flag.name} ${nextEnabled ? 'enabled' : 'disabled'}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to toggle module');
    } finally {
      setSaving(false);
    }
  }

  async function toggleIntegration(item: IntegrationItem, patch: { is_enabled?: boolean; mode?: string }) {
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/super-admin/config/integrations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: item.code, ...patch }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update integration');
      setIntegrations(data.integrations ?? []);
      setMsg(`Updated ${item.name}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Integration update failed');
    } finally {
      setSaving(false);
    }
  }

  async function checkIntegration(code: string) {
    setCheckingCode(code);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/super-admin/config/integrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      setIntegrations(data.integrations ?? integrations);
      if (data.check?.status === 'verified') {
        setMsg(data.check.message);
      } else {
        setErr(data.check?.message || 'Integration check did not verify');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Check failed');
    } finally {
      setCheckingCode(null);
    }
  }

  async function sendTestEmail() {
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/super-admin/config/notifications/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipientEmail: testEmailTo }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Test email failed');
      setMsg(`Test email sent via ${data.provider}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Test email failed');
    } finally {
      setSaving(false);
    }
  }

  async function saveMaintenance(nextMode: boolean, confirmed: boolean) {
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const scheduledIso = maintForm.maintenance_scheduled_end
        ? new Date(maintForm.maintenance_scheduled_end).toISOString()
        : '';
      const res = await fetch('/api/super-admin/config/maintenance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maintenance_mode: nextMode,
          maintenance_message: maintForm.maintenance_message,
          maintenance_reason: maintForm.maintenance_reason || null,
          maintenance_scheduled_end: scheduledIso,
          emergency_notice: maintForm.emergency_notice || null,
          read_only_mode: maintForm.read_only_mode,
          confirm: confirmed,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update maintenance controls');
      setConfirmMaintOpen(false);
      setMsg(nextMode ? 'Maintenance mode activated.' : 'Operational controls updated.');
      await loadConfig();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Maintenance update failed');
    } finally {
      setSaving(false);
    }
  }

  const navItems: Array<{ id: SubSection; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <Settings className="h-4 w-4" /> },
    { id: 'general', label: 'General Settings', icon: <Sliders className="h-4 w-4" /> },
    { id: 'features', label: 'Feature Controls', icon: <ToggleLeft className="h-4 w-4" /> },
    { id: 'defaults', label: 'Defaults & Limits', icon: <Lock className="h-4 w-4" /> },
    { id: 'integrations', label: 'Integrations', icon: <Plug className="h-4 w-4" /> },
    { id: 'notifications', label: 'Email & Notifications', icon: <Mail className="h-4 w-4" /> },
    { id: 'maintenance', label: 'Operations & Maintenance', icon: <Wrench className="h-4 w-4" /> },
    { id: 'history', label: 'Configuration History', icon: <History className="h-4 w-4" /> },
  ];

  if (loading && !settings) {
    return (
      <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">
        Loading platform configuration...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Platform Configuration & Control</h2>
          <p className="text-xs text-zinc-500">
            Last updated:{' '}
            {settings?.updated_at ? new Date(settings.updated_at).toLocaleString() : '—'}
            {settings?.updated_by_email ? ` by ${settings.updated_by_email}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadConfig()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 rounded-2xl border border-zinc-200 bg-white p-2">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSection(item.id)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              section === item.id
                ? 'bg-teal-700 text-white'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {/* 1. Overview */}
      {section === 'overview' && settings && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <p className="text-xs font-medium text-zinc-500">Platform Identity</p>
            <p className="mt-1 text-base font-bold text-zinc-900">{settings.platform_name}</p>
            <p className="mt-1 text-xs text-zinc-500">
              {settings.default_timezone} · {settings.default_currency} · {settings.default_locale}
            </p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <p className="text-xs font-medium text-zinc-500">Enabled Modules</p>
            <p className="mt-1 text-base font-bold text-zinc-900">
              {features.filter((f) => f.is_enabled).length} / {features.length}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              {features.filter((f) => f.is_critical).length} critical protected modules
            </p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <p className="text-xs font-medium text-zinc-500">Integrations Configured</p>
            <p className="mt-1 text-base font-bold text-zinc-900">
              {integrations.filter((i) => i.configuration_status === 'configured').length} / {integrations.length}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Email: {emailProviderStatus.configured ? emailProviderStatus.provider : 'unconfigured'}
            </p>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <p className="text-xs font-medium text-zinc-500">Operational State</p>
            <div className="mt-2">
              <StatusBadge tone={settings.maintenance_mode ? 'warning' : 'success'}>
                {settings.maintenance_mode ? 'Maintenance Active' : 'Operational'}
              </StatusBadge>
            </div>
            <p className="mt-2 text-xs text-zinc-500">
              Read-only: {settings.read_only_mode ? 'ON' : 'OFF'}
            </p>
          </div>
        </div>
      )}

      {/* 2. General Settings */}
      {section === 'general' && settings && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-zinc-900">General Platform Settings</h3>
              <p className="text-xs text-zinc-500">Identity, localization, and default platform metadata.</p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmReset('reset_general')}
              className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
            >
              Reset to Defaults
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-zinc-700">
              Platform Name
              <input
                type="text"
                value={generalForm.platform_name ?? ''}
                onChange={(e) => setGeneralForm({ ...generalForm, platform_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
              />
            </label>
            <label className="block text-xs font-semibold text-zinc-700">
              Platform Display Name
              <input
                type="text"
                value={generalForm.platform_display_name ?? ''}
                onChange={(e) => setGeneralForm({ ...generalForm, platform_display_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
              />
            </label>
            <label className="block text-xs font-semibold text-zinc-700">
              Support Email
              <input
                type="email"
                value={generalForm.support_email ?? ''}
                onChange={(e) => setGeneralForm({ ...generalForm, support_email: e.target.value })}
                className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
              />
            </label>
            <label className="block text-xs font-semibold text-zinc-700">
              Support Phone (Optional)
              <input
                type="text"
                value={generalForm.support_phone ?? ''}
                onChange={(e) => setGeneralForm({ ...generalForm, support_phone: e.target.value })}
                className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
              />
            </label>
            <label className="block text-xs font-semibold text-zinc-700">
              Default Timezone
              <select
                value={generalForm.default_timezone ?? 'Asia/Dhaka'}
                onChange={(e) => setGeneralForm({ ...generalForm, default_timezone: e.target.value })}
                className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
              >
                {['Asia/Dhaka', 'UTC', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Dubai', 'Europe/London', 'America/New_York'].map((tz) => (
                  <option key={tz} value={tz}>{tz}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-zinc-700">
              Default Locale & Currency
              <div className="mt-1 grid grid-cols-2 gap-2">
                <select
                  value={generalForm.default_locale ?? 'en-BD'}
                  onChange={(e) => setGeneralForm({ ...generalForm, default_locale: e.target.value })}
                  className="rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
                >
                  {['en-BD', 'bn-BD', 'en-US', 'en-GB'].map((loc) => (
                    <option key={loc} value={loc}>{loc}</option>
                  ))}
                </select>
                <select
                  value={generalForm.default_currency ?? 'BDT'}
                  onChange={(e) => setGeneralForm({ ...generalForm, default_currency: e.target.value })}
                  className="rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
                >
                  {['BDT', 'USD', 'EUR', 'GBP', 'SGD', 'AED'].map((cur) => (
                    <option key={cur} value={cur}>{cur}</option>
                  ))}
                </select>
              </div>
            </label>
            <label className="block text-xs font-semibold text-zinc-700">
              Date & Time Format
              <div className="mt-1 grid grid-cols-2 gap-2">
                <select
                  value={generalForm.date_format ?? 'DD MMM YYYY'}
                  onChange={(e) => setGeneralForm({ ...generalForm, date_format: e.target.value })}
                  className="rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
                >
                  {['DD MMM YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY'].map((df) => (
                    <option key={df} value={df}>{df}</option>
                  ))}
                </select>
                <select
                  value={generalForm.time_format ?? '12h'}
                  onChange={(e) => setGeneralForm({ ...generalForm, time_format: e.target.value })}
                  className="rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
                >
                  <option value="12h">12-hour</option>
                  <option value="24h">24-hour</option>
                </select>
              </div>
            </label>
            <label className="block text-xs font-semibold text-zinc-700">
              Public Website URL
              <input
                type="url"
                value={generalForm.public_website_url ?? ''}
                onChange={(e) => setGeneralForm({ ...generalForm, public_website_url: e.target.value })}
                className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-zinc-700">
              Default Tenant Operational Status
              <select
                value={generalForm.default_operational_status ?? 'open'}
                onChange={(e) =>
                  setGeneralForm({
                    ...generalForm,
                    default_operational_status: e.target.value as 'open' | 'busy' | 'paused',
                  })
                }
                className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
              >
                <option value="open">Open</option>
                <option value="busy">Busy</option>
                <option value="paused">Paused</option>
              </select>
            </label>
            <div className="text-xs font-semibold text-zinc-700">
              Platform Logo (PNG / JPEG / WebP)
              <div className="mt-1 flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100">
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingLogo ? 'Uploading...' : 'Upload Logo'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={uploadingLogo}
                    onChange={(e) => void handleLogoUpload(e.target.files?.[0])}
                  />
                </label>
                {settings.platform_logo_url && (
                  <span className="truncate font-mono text-xs text-zinc-500">
                    {settings.platform_logo_url}
                  </span>
                )}
              </div>
            </div>
          </div>

          <label className="block text-xs font-semibold text-zinc-700">
            Platform Description
            <textarea
              rows={2}
              value={generalForm.platform_description ?? ''}
              onChange={(e) => setGeneralForm({ ...generalForm, platform_description: e.target.value })}
              className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900"
            />
          </label>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveSection('general', generalForm)}
              className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save General Settings'}
            </button>
          </div>
        </div>
      )}

      {/* 3. Feature Controls */}
      {section === 'features' && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-zinc-900">Platform Feature & Module Controls</h3>
            <p className="text-xs text-zinc-500">
              Controls platform-wide module availability. Effective tenant access respects both platform flags and subscription entitlements.
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {features.map((flag) => (
              <div
                key={flag.code}
                className="flex items-start justify-between gap-4 rounded-xl border border-zinc-200 bg-stone-50/50 p-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-zinc-900">{flag.name}</span>
                    <StatusBadge tone={flag.is_enabled ? 'success' : 'neutral'}>
                      {flag.is_enabled ? 'Enabled' : 'Disabled'}
                    </StatusBadge>
                    {flag.is_critical && (
                      <StatusBadge tone="warning">Critical</StatusBadge>
                    )}
                  </div>
                  <p className="text-xs text-zinc-600">{flag.description}</p>
                  {flag.dependencies.length > 0 && (
                    <p className="font-mono text-[11px] text-zinc-500">
                      Depends on: {flag.dependencies.join(', ')}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={saving || (flag.is_critical && flag.is_enabled)}
                  onClick={() => {
                    if (flag.is_enabled) {
                      setPendingFeatureToggle(flag);
                    } else {
                      void toggleFeature(flag, true);
                    }
                  }}
                  title={flag.is_critical ? 'Critical module cannot be disabled' : 'Toggle module'}
                  className="shrink-0 rounded-lg p-1 text-zinc-700 hover:bg-zinc-200/60 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {flag.is_enabled ? (
                    <ToggleRight className="h-6 w-6 text-teal-700" />
                  ) : (
                    <ToggleLeft className="h-6 w-6 text-zinc-400" />
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Defaults & Limits */}
      {section === 'defaults' && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-zinc-900">System Defaults & Platform Limits</h3>
              <p className="text-xs text-zinc-500">
                New-tenant/fallback defaults never override an active restaurant&apos;s explicit subscription plan entitlements.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmReset('reset_defaults')}
              className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
            >
              Reset Defaults
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { key: 'default_trial_days', label: 'Default Trial Duration (days)', range: '0 - 90 (New tenants)', min: 0, max: 90 },
              { key: 'default_branch_limit', label: 'Fallback Branch Limit', range: '1 - 100 (New/no-plan)', min: 1, max: 100 },
              { key: 'default_staff_limit', label: 'Fallback Staff Limit', range: '1 - 500 (New/no-plan)', min: 1, max: 500 },
              { key: 'default_storage_mb', label: 'Fallback Storage Limit (MB)', range: '50 - 102400 (New/no-plan)', min: 50, max: 102400 },
              { key: 'default_menu_items_limit', label: 'Fallback Menu Item Limit', range: '5 - 5000 (New/no-plan)', min: 5, max: 5000 },
              { key: 'default_monthly_order_limit', label: 'Fallback Monthly Order Limit', range: '50 - 1000000 (New/no-plan)', min: 50, max: 1000000 },
              { key: 'max_upload_size_mb', label: 'Platform Max Upload Size (MB)', range: '1 - 25 (All tenants)', min: 1, max: 25 },
              { key: 'session_ttl_hours', label: 'Default Session TTL (hours)', range: '1 - 720 (New sessions)', min: 1, max: 720 },
              { key: 'api_rate_limit_per_min', label: 'API Rate Limit (req/min)', range: '20 - 5000 (Platform-wide)', min: 20, max: 5000 },
              { key: 'support_access_default_hours', label: 'Support Grant Duration (hours)', range: '1 - 72 (New grants)', min: 1, max: 72 },
            ].map((field) => (
              <label key={field.key} className="block rounded-xl border border-zinc-200 bg-stone-50/40 p-3 text-xs font-semibold text-zinc-700">
                {field.label}
                <input
                  type="number"
                  min={field.min}
                  max={field.max}
                  value={Number((defaultsForm as Record<string, unknown>)[field.key] ?? 0)}
                  onChange={(e) =>
                    setDefaultsForm({ ...defaultsForm, [field.key]: Number(e.target.value) })
                  }
                  className="mt-1.5 w-full rounded-lg border border-zinc-200 bg-white px-3 py-1.5 font-mono text-sm text-zinc-900"
                />
                <span className="mt-1 block font-normal text-[11px] text-zinc-500">{field.range}</span>
              </label>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveSection('defaults', defaultsForm)}
              className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Defaults & Limits'}
            </button>
          </div>
        </div>
      )}

      {/* 5. Integrations */}
      {section === 'integrations' && (
        <div className="space-y-4">
          {integrations.map((item) => (
            <div key={item.code} className="rounded-2xl border border-zinc-200 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-bold text-zinc-900">{item.name}</h4>
                    <StatusBadge
                      tone={
                        item.configuration_status === 'configured'
                          ? 'success'
                          : item.configuration_status === 'partial'
                            ? 'warning'
                            : 'danger'
                      }
                    >
                      {item.configuration_status}
                    </StatusBadge>
                    <StatusBadge
                      tone={
                        item.last_check_status === 'verified'
                          ? 'success'
                          : item.last_check_status === 'failed'
                            ? 'danger'
                            : 'neutral'
                      }
                    >
                      Check: {item.last_check_status}
                    </StatusBadge>
                  </div>
                  <p className="text-xs text-zinc-500">
                    Provider: <strong>{item.provider}</strong> · Mode: <span className="font-mono">{item.mode}</span> · Credentials: <span className="font-mono">{item.credential_source}</span>
                  </p>
                  {item.last_checked_at && (
                    <p className="text-[11px] text-zinc-500">
                      Last check: {new Date(item.last_checked_at).toLocaleString()}
                      {item.last_error ? ` — ${item.last_error}` : ''}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {item.supports_test && (
                    <button
                      type="button"
                      disabled={checkingCode === item.code}
                      onClick={() => void checkIntegration(item.code)}
                      className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                    >
                      {checkingCode === item.code ? 'Checking...' : 'Verify Connection'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={saving || item.code === 'supabase_db'}
                    onClick={() => void toggleIntegration(item, { is_enabled: !item.is_enabled })}
                    className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                  >
                    {item.is_enabled ? 'Disable' : 'Enable'}
                  </button>
                </div>
              </div>

              <div className="mt-4 grid gap-3 border-t border-zinc-100 pt-3 sm:grid-cols-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Masked Environment Status
                  </p>
                  <div className="mt-1.5 space-y-1 font-mono text-xs text-zinc-700">
                    {Object.keys(item.masked_credentials).length === 0 ? (
                      <p className="text-zinc-400">No credentials configured</p>
                    ) : (
                      Object.entries(item.masked_credentials).map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-2">
                          <span className="text-zinc-500">{k}:</span>
                          <span>{v ?? 'Missing'}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Required Configuration Keys
                  </p>
                  <ul className="mt-1.5 space-y-1 font-mono text-xs text-zinc-600">
                    {item.required_fields.map((rf) => (
                      <li key={rf}>{rf}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 6. Email & Notifications */}
      {section === 'notifications' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4 lg:col-span-2">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-zinc-900">Email & Notification Settings</h3>
                <p className="text-xs text-zinc-500">
                  Provider credentials remain in server environment variables; non-secret sender defaults are managed here.
                </p>
              </div>
              <StatusBadge tone={emailProviderStatus.configured ? 'success' : 'warning'}>
                {emailProviderStatus.configured
                  ? `Provider: ${emailProviderStatus.provider}`
                  : 'Provider Unconfigured'}
              </StatusBadge>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700">
                <input
                  type="checkbox"
                  checked={Boolean(notifForm.email_enabled)}
                  onChange={(e) => setNotifForm({ ...notifForm, email_enabled: e.target.checked })}
                />
                Enable Transactional Email Delivery
              </label>
              <label className="block text-xs font-semibold text-zinc-700">
                Active Email Driver
                <select
                  value={notifForm.email_provider ?? 'auto'}
                  onChange={(e) =>
                    setNotifForm({
                      ...notifForm,
                      email_provider: e.target.value as 'auto' | 'resend' | 'smtp' | 'disabled',
                    })
                  }
                  className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm"
                >
                  <option value="auto">Auto (Resend / SMTP from env)</option>
                  <option value="resend">Resend</option>
                  <option value="smtp">SMTP</option>
                  <option value="disabled">Disabled</option>
                </select>
              </label>
              <label className="block text-xs font-semibold text-zinc-700">
                Sender Display Name
                <input
                  type="text"
                  value={notifForm.email_sender_name ?? ''}
                  onChange={(e) => setNotifForm({ ...notifForm, email_sender_name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-xs font-semibold text-zinc-700">
                Sender Email Address
                <input
                  type="email"
                  value={notifForm.email_sender_address ?? ''}
                  onChange={(e) => setNotifForm({ ...notifForm, email_sender_address: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-xs font-semibold text-zinc-700">
                Reply-To Email (Optional)
                <input
                  type="email"
                  value={notifForm.email_reply_to ?? ''}
                  onChange={(e) => setNotifForm({ ...notifForm, email_reply_to: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-xs font-semibold text-zinc-700">
                SMS Provider (Infrastructure Status)
                <select
                  value={notifForm.sms_provider ?? 'none'}
                  onChange={(e) =>
                    setNotifForm({
                      ...notifForm,
                      sms_provider: e.target.value as 'none' | 'sslwireless' | 'twilio',
                    })
                  }
                  className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm"
                >
                  <option value="none">None (Not Configured)</option>
                  <option value="sslwireless">SSL Wireless (Requires Env Keys)</option>
                  <option value="twilio">Twilio (Requires Env Keys)</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap gap-4 border-t border-zinc-100 pt-3 text-xs text-zinc-700">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(notifForm.notify_on_new_order)}
                  onChange={(e) => setNotifForm({ ...notifForm, notify_on_new_order: e.target.checked })}
                />
                Notify on New Order
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(notifForm.notify_on_order_ready)}
                  onChange={(e) => setNotifForm({ ...notifForm, notify_on_order_ready: e.target.checked })}
                />
                Notify on Order Ready
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(notifForm.notify_on_subscription_events)}
                  onChange={(e) =>
                    setNotifForm({ ...notifForm, notify_on_subscription_events: e.target.checked })
                  }
                />
                Notify on Subscription Events
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveSection('notifications', notifForm)}
                className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                Save Notification Config
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
            <h3 className="text-sm font-bold text-zinc-900">Send Test Email</h3>
            <p className="text-xs text-zinc-500">
              Requires a real configured email provider (`RESEND_API_KEY` or `SMTP_HOST`). Delivery will never be simulated.
            </p>
            <label className="block text-xs font-semibold text-zinc-700">
              Destination Email
              <input
                type="email"
                placeholder="ops@qrdine.app"
                value={testEmailTo}
                onChange={(e) => setTestEmailTo(e.target.value)}
                className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm"
              />
            </label>
            <button
              type="button"
              disabled={saving || !testEmailTo || !emailProviderStatus.configured}
              onClick={() => void sendTestEmail()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              Send Live Test Email
            </button>
          </div>
        </div>
      )}

      {/* 7. Maintenance & Operations */}
      {section === 'maintenance' && settings && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-zinc-900">Operations & Maintenance Mode</h3>
              <p className="text-xs text-zinc-500">
                Blocks customer QR pages (`/r/*`, `/q/*`, `/track/*`, `/customer/*`) and `/api/public/*` while keeping `/super-admin`, `/login`, `/api/auth/*`, `/api/health`, and payment webhooks operational.
              </p>
            </div>
            <StatusBadge tone={settings.maintenance_mode ? 'danger' : 'success'}>
              {settings.maintenance_mode ? 'Maintenance Mode ON' : 'Normal Operations'}
            </StatusBadge>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-zinc-700">
              Public Maintenance Message
              <textarea
                rows={3}
                value={maintForm.maintenance_message}
                onChange={(e) => setMaintForm({ ...maintForm, maintenance_message: e.target.value })}
                className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm"
              />
            </label>
            <div className="space-y-3">
              <label className="block text-xs font-semibold text-zinc-700">
                Internal Maintenance Reason
                <input
                  type="text"
                  value={maintForm.maintenance_reason}
                  onChange={(e) => setMaintForm({ ...maintForm, maintenance_reason: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-xs font-semibold text-zinc-700">
                Scheduled End (Optional)
                <input
                  type="datetime-local"
                  value={maintForm.maintenance_scheduled_end}
                  onChange={(e) => setMaintForm({ ...maintForm, maintenance_scheduled_end: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm"
                />
              </label>
            </div>
          </div>

          <label className="block text-xs font-semibold text-zinc-700">
            Emergency Operational Notice (Optional)
            <input
              type="text"
              value={maintForm.emergency_notice}
              onChange={(e) => setMaintForm({ ...maintForm, emergency_notice: e.target.value })}
              className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm"
            />
          </label>

          <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700">
            <input
              type="checkbox"
              checked={maintForm.read_only_mode}
              onChange={(e) => setMaintForm({ ...maintForm, read_only_mode: e.target.checked })}
            />
            Read-Only Ordering Pause (Rejects new customer orders while keeping menus browsable)
          </label>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-zinc-100 pt-4">
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveMaintenance(false, false)}
              className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
            >
              {settings.maintenance_mode ? 'Deactivate Maintenance Mode' : 'Save Operational Settings'}
            </button>
            {!settings.maintenance_mode && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmMaintOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Activate Maintenance Mode
              </button>
            )}
          </div>
        </div>
      )}

      {/* 8. Configuration History */}
      {section === 'history' && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-zinc-900">Configuration Change History</h3>
            <div className="flex flex-wrap gap-2">
              <select
                value={histCat}
                onChange={(e) => {
                  setHistCat(e.target.value);
                  setHistPage(1);
                }}
                className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs"
              >
                <option value="">All Categories</option>
                <option value="platform_settings">General / Defaults / Notifications</option>
                <option value="platform_feature_flag">Feature Flags</option>
                <option value="platform_integration">Integrations</option>
                <option value="platform_maintenance">Maintenance & Operations</option>
              </select>
              <select
                value={histAdmin}
                onChange={(e) => {
                  setHistAdmin(e.target.value);
                  setHistPage(1);
                }}
                className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs"
              >
                <option value="">All Admins</option>
                {historyAdmins.map((a) => (
                  <option key={a.id} value={a.id}>{a.email}</option>
                ))}
              </select>
            </div>
          </div>

          {history.length === 0 ? (
            <p className="py-8 text-center text-xs text-zinc-500">No configuration changes recorded for these filters.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-200 text-zinc-500">
                    <th className="py-2 pr-3 font-semibold">Timestamp</th>
                    <th className="py-2 pr-3 font-semibold">Admin</th>
                    <th className="py-2 pr-3 font-semibold">Category</th>
                    <th className="py-2 pr-3 font-semibold">Action</th>
                    <th className="py-2 pr-3 font-semibold">Reason</th>
                    <th className="py-2 font-semibold text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {history.map((h) => (
                    <tr key={h.id}>
                      <td className="py-2.5 pr-3 text-zinc-500">
                        {new Date(h.created_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-zinc-800">{h.actor_email || h.actor_role}</td>
                      <td className="py-2.5 pr-3 font-mono text-zinc-600">{h.entity_type}</td>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-zinc-900">{h.action}</td>
                      <td className="py-2.5 pr-3 text-zinc-600">{h.reason || '—'}</td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedHistory(h)}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50"
                        >
                          <Eye className="h-3 w-3" />
                          Diff
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 text-xs text-zinc-500">
            <span>Page {histPage} of {histTotalPages}</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={histPage <= 1}
                onClick={() => setHistPage((p) => p - 1)}
                className="rounded-lg border border-zinc-200 px-3 py-1 disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={histPage >= histTotalPages}
                onClick={() => setHistPage((p) => p + 1)}
                className="rounded-lg border border-zinc-200 px-3 py-1 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation: Activate Maintenance Mode */}
      <Modal
        open={confirmMaintOpen}
        onClose={() => setConfirmMaintOpen(false)}
        title="Confirm Maintenance Mode Activation"
      >
        <div className="space-y-4 text-xs text-zinc-700">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
            Activating maintenance mode will immediately redirect customer QR routes (`/r/*`, `/q/*`, `/track/*`, `/customer/*`) to `/maintenance` and return HTTP 503 on `/api/public/*`. Super Admin (`/super-admin`), `/login`, `/api/auth/*`, `/api/health`, and SSLCommerz webhooks remain accessible.
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmMaintOpen(false)}
              className="rounded-xl border border-zinc-200 px-3 py-2 font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveMaintenance(true, true)}
              className="rounded-xl bg-amber-700 px-4 py-2 font-semibold text-white hover:bg-amber-800"
            >
              Confirm & Activate
            </button>
          </div>
        </div>
      </Modal>

      {/* Confirmation: Reset Defaults */}
      <Modal
        open={Boolean(confirmReset)}
        onClose={() => setConfirmReset(null)}
        title="Confirm Reset to Platform Defaults"
      >
        <div className="space-y-4 text-xs text-zinc-700">
          <p>
            This will overwrite the current {confirmReset === 'reset_general' ? 'General Settings' : 'Defaults & Limits'} with factory defaults and record the change in the audit log.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmReset(null)}
              className="rounded-xl border border-zinc-200 px-3 py-2 font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => confirmReset && void executeReset(confirmReset)}
              className="rounded-xl bg-rose-700 px-4 py-2 font-semibold text-white hover:bg-rose-800"
            >
              Confirm Reset
            </button>
          </div>
        </div>
      </Modal>

      {/* Confirmation: Disable Module */}
      <Modal
        open={Boolean(pendingFeatureToggle)}
        onClose={() => setPendingFeatureToggle(null)}
        title="Disable Platform Module"
      >
        {pendingFeatureToggle && (
          <div className="space-y-4 text-xs text-zinc-700">
            <p>
              Disabling <strong>{pendingFeatureToggle.name}</strong> will block this capability across all restaurants regardless of subscription plan. Dependent modules must be disabled first.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingFeatureToggle(null)}
                className="rounded-xl border border-zinc-200 px-3 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void toggleFeature(pendingFeatureToggle, false)}
                className="rounded-xl bg-rose-700 px-4 py-2 font-semibold text-white hover:bg-rose-800"
              >
                Disable Module
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* History Detail Modal */}
      <Modal
        open={Boolean(selectedHistory)}
        onClose={() => setSelectedHistory(null)}
        title="Configuration Change Diff"
        maxWidth="max-w-2xl"
      >
        {selectedHistory && (
          <div className="space-y-3 text-xs">
            <p className="font-mono text-zinc-700">
              {selectedHistory.action} · {selectedHistory.entity_type} ({selectedHistory.entity_id ?? 'global'})
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="mb-1 font-semibold text-zinc-500">Previous Value</p>
                <pre className="max-h-64 overflow-auto rounded-xl bg-zinc-100 p-3 font-mono text-[11px] text-zinc-800">
                  {JSON.stringify(selectedHistory.before_data, null, 2)}
                </pre>
              </div>
              <div>
                <p className="mb-1 font-semibold text-zinc-500">New Value</p>
                <pre className="max-h-64 overflow-auto rounded-xl bg-zinc-100 p-3 font-mono text-[11px] text-zinc-800">
                  {JSON.stringify(selectedHistory.after_data, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
