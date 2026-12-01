'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldAlert, ShieldCheck, Activity, KeyRound, Users, Building2,
  FileSearch, CheckSquare, HeartPulse, RefreshCw, Eye, Lock, Unlock,
  Download, AlertTriangle, CheckCircle2,
} from 'lucide-react';
import { StatusBadge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';

type SecSubSection =
  | 'overview'
  | 'events'
  | 'alerts'
  | 'auth'
  | 'privileged'
  | 'tenants'
  | 'audit'
  | 'config'
  | 'health';

interface SecurityOverviewData {
  metrics: {
    failedLogins24h: number;
    privilegedLogins24h: number;
    lockedAccounts: number;
    superAdminActions24h: number;
    activeSupportGrants: number;
    rateLimitEvents24h: number;
    unauthorizedAttempts24h: number;
    openAlerts: number;
    criticalHighAlerts: number;
    auditEvents24h: number;
  };
  configWarnings: number;
  recentEvents: SecurityEventRow[];
  activeAlerts: SecurityAlertRow[];
  configChecks: ConfigCheckItem[];
  systemHealth: SystemHealthData;
}

interface SecurityEventRow {
  id: string;
  category: string;
  event_type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  actor_email: string | null;
  restaurant_name: string | null;
  ip_address: string | null;
  source: string;
  summary: string;
  metadata?: unknown;
  created_at: string;
}

interface SecurityAlertRow {
  id: string;
  alert_type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 'new' | 'acknowledged' | 'investigating' | 'resolved' | 'dismissed';
  title: string;
  description?: string;
  evidence_summary?: string;
  related_event_count: number;
  last_event_at: string;
  restaurant_name: string | null;
  assigned_to_email?: string | null;
  investigation_notes?: string | null;
  resolution_notes?: string | null;
  created_at: string;
}

interface ConfigCheckItem {
  key: string;
  name: string;
  status: 'secure_verified' | 'warning' | 'needs_configuration' | 'not_verified' | 'not_applicable';
  explanation: string;
  actualResult: string;
  evidence: string;
  remediation: string;
}

interface SystemHealthData {
  securityEventWriter: string;
  auditWriter: string;
  rateLimiter: string;
  rlsEnforcement: string;
  databaseMode: string;
  externalMonitoring: string;
  totals: {
    securityEvents: number;
    auditLogs: number;
    openAlerts: number;
  };
}

interface AccessData {
  superAdmins: Array<{
    id: string;
    email: string;
    full_name: string | null;
    is_active: boolean;
    totp_enabled: boolean;
    failed_login_attempts: number;
    locked_until: string | null;
    last_login_at: string | null;
    active_sessions: number;
  }>;
  supportGrants: Array<{
    id: string;
    restaurant_name: string;
    granted_to_email: string;
    granted_by_email: string;
    reason: string;
    expires_at: string;
    revoked_at: string | null;
    created_at: string;
  }>;
  lockedUsers: Array<{
    id: string;
    email: string;
    full_name: string | null;
    is_super_admin: boolean;
    is_active: boolean;
    failed_login_attempts: number;
    locked_until: string | null;
    last_login_at: string | null;
  }>;
  tenantOverview: Array<{
    id: string;
    name: string;
    slug: string;
    onboarding_status: string;
    operational_status: string;
    active_staff_count: number;
    disabled_staff_count: number;
    active_sessions: number;
  }>;
}

interface AuditInvestigationRow {
  id: string;
  restaurant_name: string | null;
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

function severityTone(sev: string): 'neutral' | 'warning' | 'danger' {
  if (sev === 'critical' || sev === 'high') return 'danger';
  if (sev === 'medium') return 'warning';
  return 'neutral';
}

function checkTone(status: ConfigCheckItem['status']): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'secure_verified') return 'success';
  if (status === 'warning') return 'warning';
  if (status === 'needs_configuration') return 'danger';
  return 'neutral';
}

export function SecurityCenterPanel() {
  const [section, setSection] = useState<SecSubSection>('overview');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const [overview, setOverview] = useState<SecurityOverviewData | null>(null);
  const [access, setAccess] = useState<AccessData | null>(null);

  // Events
  const [events, setEvents] = useState<SecurityEventRow[]>([]);
  const [evCat, setEvCat] = useState('');
  const [evSev, setEvSev] = useState('');
  const [evSearch, setEvSearch] = useState('');
  const [evPage, setEvPage] = useState(1);
  const [evTotalPages, setEvTotalPages] = useState(1);
  const [selectedEvent, setSelectedEvent] = useState<SecurityEventRow | null>(null);

  // Alerts
  const [alerts, setAlerts] = useState<SecurityAlertRow[]>([]);
  const [alStatus, setAlStatus] = useState('');
  const [alSev, setAlSev] = useState('');
  const [alPage, setAlPage] = useState(1);
  const [alTotalPages, setAlTotalPages] = useState(1);
  const [alertModal, setAlertModal] = useState<{
    alert: SecurityAlertRow;
    history: Array<{ id: string; actor_email: string | null; from_status: string | null; to_status: string; note: string | null; created_at: string }>;
    admins: Array<{ id: string; email: string }>;
  } | null>(null);
  const [nextAlertStatus, setNextAlertStatus] = useState('acknowledged');
  const [alertNotes, setAlertNotes] = useState('');
  const [alertReason, setAlertReason] = useState('');

  // Audit
  const [auditLogs, setAuditLogs] = useState<AuditInvestigationRow[]>([]);
  const [auditTypes, setAuditTypes] = useState<string[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditType, setAuditType] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [selectedAudit, setSelectedAudit] = useState<AuditInvestigationRow | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [ovRes, accRes] = await Promise.all([
        fetch('/api/super-admin/security/overview'),
        fetch('/api/super-admin/security/access'),
      ]);
      if (!ovRes.ok) throw new Error('Failed to load security overview');
      setOverview(await ovRes.json());
      if (accRes.ok) setAccess(await accRes.json());
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load security data');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadEvents = useCallback(async () => {
    const qs = new URLSearchParams({ page: String(evPage), limit: '20' });
    if (evCat) qs.set('category', evCat);
    if (evSev) qs.set('severity', evSev);
    if (evSearch.trim()) qs.set('search', evSearch.trim());
    const res = await fetch(`/api/super-admin/security/events?${qs.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setEvents(data.events ?? []);
      setEvTotalPages(data.pagination?.totalPages ?? 1);
    }
  }, [evPage, evCat, evSev, evSearch]);

  const loadAlerts = useCallback(async () => {
    const qs = new URLSearchParams({ page: String(alPage), limit: '20' });
    if (alStatus) qs.set('status', alStatus);
    if (alSev) qs.set('severity', alSev);
    const res = await fetch(`/api/super-admin/security/alerts?${qs.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setAlerts(data.alerts ?? []);
      setAlTotalPages(data.pagination?.totalPages ?? 1);
    }
  }, [alPage, alStatus, alSev]);

  const loadAudit = useCallback(async () => {
    const qs = new URLSearchParams({ page: String(auditPage), limit: '20' });
    if (auditSearch.trim()) qs.set('search', auditSearch.trim());
    if (auditType) qs.set('entityType', auditType);
    const res = await fetch(`/api/super-admin/security/audit?${qs.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setAuditLogs(data.logs ?? []);
      setAuditTypes(data.entityTypes ?? []);
      setAuditTotalPages(data.pagination?.totalPages ?? 1);
    }
  }, [auditPage, auditSearch, auditType]);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadOverview();
    }, 0);
    return () => clearTimeout(id);
  }, [loadOverview]);

  useEffect(() => {
    if (section !== 'events') return;
    const id = setTimeout(() => void loadEvents(), 0);
    return () => clearTimeout(id);
  }, [section, loadEvents]);

  useEffect(() => {
    if (section !== 'alerts') return;
    const id = setTimeout(() => void loadAlerts(), 0);
    return () => clearTimeout(id);
  }, [section, loadAlerts]);

  useEffect(() => {
    if (section !== 'audit') return;
    const id = setTimeout(() => void loadAudit(), 0);
    return () => clearTimeout(id);
  }, [section, loadAudit]);

  async function openAlertDetail(alertId: string) {
    const res = await fetch(`/api/super-admin/security/alerts/${alertId}`);
    if (res.ok) {
      const data = await res.json();
      setAlertModal(data);
      setNextAlertStatus(data.alert.status === 'new' ? 'acknowledged' : data.alert.status);
      setAlertNotes(data.alert.investigation_notes ?? '');
      setAlertReason('');
    }
  }

  async function updateAlertStatus() {
    if (!alertModal) return;
    setErr('');
    setMsg('');
    const res = await fetch(`/api/super-admin/security/alerts/${alertModal.alert.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: nextAlertStatus,
        investigationNotes: alertNotes || undefined,
        resolutionNotes: alertReason || undefined,
        reason: alertReason || `Updated to ${nextAlertStatus}`,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || 'Failed to update alert status');
      return;
    }
    setMsg(`Alert updated to ${nextAlertStatus}.`);
    setAlertModal(null);
    await Promise.all([loadAlerts(), loadOverview()]);
  }

  async function runAccessAction(payload: Record<string, unknown>, successText: string) {
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/security/access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || 'Access action failed');
      return;
    }
    setMsg(successText);
    await loadOverview();
  }

  function exportAuditJson() {
    const blob = new Blob([JSON.stringify(auditLogs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `qrdine-audit-page-${auditPage}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const navItems: Array<{ id: SecSubSection; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Security Overview', icon: <ShieldCheck className="h-4 w-4" /> },
    { id: 'events', label: 'Security Events', icon: <Activity className="h-4 w-4" /> },
    { id: 'alerts', label: 'Alerts & Incidents', icon: <ShieldAlert className="h-4 w-4" /> },
    { id: 'auth', label: 'Auth Security', icon: <KeyRound className="h-4 w-4" /> },
    { id: 'privileged', label: 'Privileged Access', icon: <Users className="h-4 w-4" /> },
    { id: 'tenants', label: 'Tenant Oversight', icon: <Building2 className="h-4 w-4" /> },
    { id: 'audit', label: 'Audit Investigation', icon: <FileSearch className="h-4 w-4" /> },
    { id: 'config', label: 'Config Review', icon: <CheckSquare className="h-4 w-4" /> },
    { id: 'health', label: 'System Health', icon: <HeartPulse className="h-4 w-4" /> },
  ];

  if (loading && !overview) {
    return (
      <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">
        Loading Security & Audit Center...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Security & Audit Center</h2>
          <p className="text-xs text-zinc-500">
            Evidence-based security telemetry, RLS verification, incident investigation, and immutable audit logs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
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

      <div className="flex flex-wrap gap-2 rounded-2xl border border-zinc-200 bg-white p-2">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSection(item.id)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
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

      {/* 1. Security Overview */}
      {section === 'overview' && overview && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <button
              type="button"
              onClick={() => setSection('alerts')}
              className="rounded-2xl border border-zinc-200 bg-white p-4 text-left hover:border-teal-600"
            >
              <p className="text-xs font-medium text-zinc-500">Unresolved Alerts</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{overview.metrics.openAlerts}</p>
              <p className="mt-1 text-xs text-rose-700">{overview.metrics.criticalHighAlerts} high / critical</p>
            </button>
            <button
              type="button"
              onClick={() => setSection('auth')}
              className="rounded-2xl border border-zinc-200 bg-white p-4 text-left hover:border-teal-600"
            >
              <p className="text-xs font-medium text-zinc-500">Failed Logins (24h)</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{overview.metrics.failedLogins24h}</p>
              <p className="mt-1 text-xs text-zinc-500">{overview.metrics.lockedAccounts} locked accounts</p>
            </button>
            <button
              type="button"
              onClick={() => setSection('events')}
              className="rounded-2xl border border-zinc-200 bg-white p-4 text-left hover:border-teal-600"
            >
              <p className="text-xs font-medium text-zinc-500">API / Access Blocks (24h)</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">
                {overview.metrics.rateLimitEvents24h + overview.metrics.unauthorizedAttempts24h}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                {overview.metrics.rateLimitEvents24h} rate-limit · {overview.metrics.unauthorizedAttempts24h} unauth
              </p>
            </button>
            <button
              type="button"
              onClick={() => setSection('privileged')}
              className="rounded-2xl border border-zinc-200 bg-white p-4 text-left hover:border-teal-600"
            >
              <p className="text-xs font-medium text-zinc-500">Privileged Activity (24h)</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{overview.metrics.superAdminActions24h}</p>
              <p className="mt-1 text-xs text-zinc-500">{overview.metrics.activeSupportGrants} active support grants</p>
            </button>
            <button
              type="button"
              onClick={() => setSection('config')}
              className="rounded-2xl border border-zinc-200 bg-white p-4 text-left hover:border-teal-600"
            >
              <p className="text-xs font-medium text-zinc-500">Config Warnings</p>
              <p className="mt-1 font-mono text-2xl font-bold text-zinc-900">{overview.configWarnings}</p>
              <p className="mt-1 text-xs text-zinc-500">{overview.systemHealth.externalMonitoring}</p>
            </button>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-zinc-900">Active Security Alerts</h3>
                <button type="button" onClick={() => setSection('alerts')} className="text-xs font-semibold text-teal-700">
                  View all
                </button>
              </div>
              {overview.activeAlerts.length === 0 ? (
                <p className="mt-4 text-xs text-zinc-500">No unresolved security alerts.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {overview.activeAlerts.map((a) => (
                    <div
                      key={a.id}
                      className={`rounded-xl border p-3 text-xs ${
                        a.severity === 'critical' || a.severity === 'high'
                          ? 'border-rose-200 bg-rose-50/50'
                          : 'border-zinc-200 bg-stone-50/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-zinc-900">{a.title}</span>
                        <div className="flex items-center gap-1.5">
                          <StatusBadge tone={severityTone(a.severity)}>{a.severity}</StatusBadge>
                          <StatusBadge tone="neutral">{a.status}</StatusBadge>
                        </div>
                      </div>
                      <p className="mt-1 text-zinc-600">
                        Events: {a.related_event_count} · Last: {new Date(a.last_event_at).toLocaleString()}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-zinc-900">Recent Security Events</h3>
                <button type="button" onClick={() => setSection('events')} className="text-xs font-semibold text-teal-700">
                  View all
                </button>
              </div>
              {overview.recentEvents.length === 0 ? (
                <p className="mt-4 text-xs text-zinc-500">No security events recorded yet.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {overview.recentEvents.map((ev) => (
                    <div key={ev.id} className="rounded-xl border border-zinc-200 bg-stone-50/40 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-zinc-900">{ev.event_type}</span>
                        <StatusBadge tone={severityTone(ev.severity)}>{ev.severity}</StatusBadge>
                      </div>
                      <p className="mt-1 text-zinc-600">{ev.summary}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. Security Events */}
      {section === 'events' && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-zinc-900">Security Events Log</h3>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Search event, summary, IP..."
                value={evSearch}
                onChange={(e) => {
                  setEvSearch(e.target.value);
                  setEvPage(1);
                }}
                className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs"
              />
              <select
                value={evCat}
                onChange={(e) => {
                  setEvCat(e.target.value);
                  setEvPage(1);
                }}
                className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs"
              >
                <option value="">All Categories</option>
                <option value="authentication">Authentication</option>
                <option value="privileged_access">Privileged Access</option>
                <option value="platform_config">Platform Config</option>
                <option value="api_protection">API Protection</option>
                <option value="tenant_security">Tenant Security</option>
              </select>
              <select
                value={evSev}
                onChange={(e) => {
                  setEvSev(e.target.value);
                  setEvPage(1);
                }}
                className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs"
              >
                <option value="">All Severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>

          {events.length === 0 ? (
            <p className="py-8 text-center text-xs text-zinc-500">No security events match your filters.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-200 text-zinc-500">
                    <th className="py-2 pr-3">Time</th>
                    <th className="py-2 pr-3">Severity</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3">Event Type</th>
                    <th className="py-2 pr-3">Actor / IP</th>
                    <th className="py-2 pr-3">Summary</th>
                    <th className="py-2 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {events.map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2.5 pr-3 text-zinc-500">{new Date(ev.created_at).toLocaleString()}</td>
                      <td className="py-2.5 pr-3"><StatusBadge tone={severityTone(ev.severity)}>{ev.severity}</StatusBadge></td>
                      <td className="py-2.5 pr-3 font-mono text-zinc-600">{ev.category}</td>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-zinc-900">{ev.event_type}</td>
                      <td className="py-2.5 pr-3 text-zinc-600">{ev.actor_email || ev.ip_address || 'system'}</td>
                      <td className="py-2.5 pr-3 text-zinc-700">{ev.summary}</td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedEvent(ev)}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2 py-1 text-[11px] font-semibold text-zinc-700"
                        >
                          <Eye className="h-3 w-3" /> Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Page {evPage} of {evTotalPages}</span>
            <div className="flex gap-2">
              <button type="button" disabled={evPage <= 1} onClick={() => setEvPage((p) => p - 1)} className="rounded-lg border border-zinc-200 px-3 py-1 disabled:opacity-40">Prev</button>
              <button type="button" disabled={evPage >= evTotalPages} onClick={() => setEvPage((p) => p + 1)} className="rounded-lg border border-zinc-200 px-3 py-1 disabled:opacity-40">Next</button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Alerts & Incidents */}
      {section === 'alerts' && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-zinc-900">Security Alerts & Incidents</h3>
            <div className="flex flex-wrap gap-2">
              <select value={alStatus} onChange={(e) => { setAlStatus(e.target.value); setAlPage(1); }} className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs">
                <option value="">All Statuses</option>
                <option value="new">New</option>
                <option value="acknowledged">Acknowledged</option>
                <option value="investigating">Investigating</option>
                <option value="resolved">Resolved</option>
                <option value="dismissed">Dismissed</option>
              </select>
              <select value={alSev} onChange={(e) => { setAlSev(e.target.value); setAlPage(1); }} className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs">
                <option value="">All Severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>

          {alerts.length === 0 ? (
            <p className="py-8 text-center text-xs text-zinc-500">No security alerts found.</p>
          ) : (
            <div className="space-y-2.5">
              {alerts.map((a) => (
                <div
                  key={a.id}
                  className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 text-xs ${
                    a.severity === 'critical' || a.severity === 'high'
                      ? 'border-rose-200 bg-rose-50/40'
                      : 'border-zinc-200 bg-stone-50/40'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-zinc-900">{a.title}</span>
                      <StatusBadge tone={severityTone(a.severity)}>{a.severity}</StatusBadge>
                      <StatusBadge tone={a.status === 'resolved' ? 'success' : 'warning'}>{a.status}</StatusBadge>
                    </div>
                    <p className="text-zinc-600">{a.evidence_summary}</p>
                    <p className="text-[11px] text-zinc-500">
                      Events: {a.related_event_count} · Created: {new Date(a.created_at).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void openAlertDetail(a.id)}
                    className="min-h-[38px] rounded-xl bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    Investigate
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Page {alPage} of {alTotalPages}</span>
            <div className="flex gap-2">
              <button type="button" disabled={alPage <= 1} onClick={() => setAlPage((p) => p - 1)} className="rounded-lg border border-zinc-200 px-3 py-1 disabled:opacity-40">Prev</button>
              <button type="button" disabled={alPage >= alTotalPages} onClick={() => setAlPage((p) => p + 1)} className="rounded-lg border border-zinc-200 px-3 py-1 disabled:opacity-40">Next</button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Authentication Security */}
      {section === 'auth' && access && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-zinc-900">Authentication Security & Lockouts</h3>
            <p className="text-xs text-zinc-500">Accounts with failed login attempts or active lockouts.</p>
          </div>
          {access.lockedUsers.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-500">No locked accounts or recent failed login counters.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-200 text-zinc-500">
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Failed Attempts</th>
                    <th className="py-2 pr-3">Locked Until</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {access.lockedUsers.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2.5 pr-3 font-medium text-zinc-900">{u.email}</td>
                      <td className="py-2.5 pr-3 font-mono">{u.failed_login_attempts}</td>
                      <td className="py-2.5 pr-3 text-zinc-600">{u.locked_until ? new Date(u.locked_until).toLocaleString() : 'Not locked'}</td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void runAccessAction({ action: 'unlock_user', userId: u.id, reason: 'Super Admin security review unlock' }, `Unlocked ${u.email}`)}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                        >
                          <Unlock className="h-3 w-3" /> Unlock / Reset Counter
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 5. Admin & Privileged Access */}
      {section === 'privileged' && access && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
            <h3 className="text-sm font-bold text-zinc-900">Super Admin Accounts & Sessions</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-200 text-zinc-500">
                    <th className="py-2 pr-3">Admin</th>
                    <th className="py-2 pr-3">2FA</th>
                    <th className="py-2 pr-3">Active Sessions</th>
                    <th className="py-2 pr-3">Last Login</th>
                    <th className="py-2 text-right">Session Control</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {access.superAdmins.map((sa) => (
                    <tr key={sa.id}>
                      <td className="py-2.5 pr-3 font-medium text-zinc-900">{sa.email}</td>
                      <td className="py-2.5 pr-3">
                        <StatusBadge tone={sa.totp_enabled ? 'success' : 'warning'}>
                          {sa.totp_enabled ? '2FA Enabled' : '2FA Not Enrolled'}
                        </StatusBadge>
                      </td>
                      <td className="py-2.5 pr-3 font-mono">{sa.active_sessions}</td>
                      <td className="py-2.5 pr-3 text-zinc-600">{sa.last_login_at ? new Date(sa.last_login_at).toLocaleString() : '—'}</td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void runAccessAction({ action: 'revoke_user_sessions', userId: sa.id, reason: 'Privileged session audit revocation' }, `Revoked sessions for ${sa.email}`)}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                        >
                          <Lock className="h-3 w-3" /> Revoke Sessions
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
            <h3 className="text-sm font-bold text-zinc-900">Time-Limited Support Access Grants</h3>
            {access.supportGrants.length === 0 ? (
              <p className="text-xs text-zinc-500">No support access grants recorded.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200 text-zinc-500">
                      <th className="py-2 pr-3">Restaurant</th>
                      <th className="py-2 pr-3">Granted To</th>
                      <th className="py-2 pr-3">Reason</th>
                      <th className="py-2 pr-3">Expires</th>
                      <th className="py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {access.supportGrants.map((g) => {
                      const active = !g.revoked_at && new Date(g.expires_at) > new Date();
                      return (
                        <tr key={g.id}>
                          <td className="py-2.5 pr-3 font-medium text-zinc-900">{g.restaurant_name}</td>
                          <td className="py-2.5 pr-3">{g.granted_to_email}</td>
                          <td className="py-2.5 pr-3 text-zinc-600">{g.reason}</td>
                          <td className="py-2.5 pr-3 text-zinc-500">{new Date(g.expires_at).toLocaleString()}</td>
                          <td className="py-2.5 text-right">
                            {active ? (
                              <button
                                type="button"
                                onClick={() => void runAccessAction({ action: 'revoke_support_grant', grantId: g.id, reason: 'Revoked from Security Center' }, 'Support grant revoked')}
                                className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800"
                              >
                                Revoke
                              </button>
                            ) : (
                              <StatusBadge tone="neutral">{g.revoked_at ? 'Revoked' : 'Expired'}</StatusBadge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 6. Tenant Access Oversight */}
      {section === 'tenants' && access && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
          <h3 className="text-sm font-bold text-zinc-900">Tenant Access Oversight</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 text-zinc-500">
                  <th className="py-2 pr-3">Restaurant</th>
                  <th className="py-2 pr-3">Onboarding</th>
                  <th className="py-2 pr-3">Operational</th>
                  <th className="py-2 pr-3">Active / Disabled Staff</th>
                  <th className="py-2 pr-3">Active Sessions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {access.tenantOverview.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 pr-3 font-medium text-zinc-900">{t.name}</td>
                    <td className="py-2.5 pr-3"><StatusBadge tone={t.onboarding_status === 'approved' ? 'success' : 'warning'}>{t.onboarding_status}</StatusBadge></td>
                    <td className="py-2.5 pr-3 font-mono text-zinc-600">{t.operational_status}</td>
                    <td className="py-2.5 pr-3 font-mono">{t.active_staff_count} / {t.disabled_staff_count}</td>
                    <td className="py-2.5 pr-3 font-mono">{t.active_sessions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 7. Audit Investigation */}
      {section === 'audit' && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-zinc-900">Audit Log Investigation</h3>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Search action, actor, reason..."
                value={auditSearch}
                onChange={(e) => { setAuditSearch(e.target.value); setAuditPage(1); }}
                className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs"
              />
              <select value={auditType} onChange={(e) => { setAuditType(e.target.value); setAuditPage(1); }} className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs">
                <option value="">All Entity Types</option>
                {auditTypes.map((et) => <option key={et} value={et}>{et}</option>)}
              </select>
              <button
                type="button"
                onClick={exportAuditJson}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
              >
                <Download className="h-3.5 w-3.5" /> Export Page JSON
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 text-zinc-500">
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Entity</th>
                  <th className="py-2 pr-3">Tenant</th>
                  <th className="py-2 text-right">Diff</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 pr-3 text-zinc-500">{new Date(l.created_at).toLocaleString()}</td>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-zinc-900">{l.action}</td>
                    <td className="py-2.5 pr-3 text-zinc-700">{l.actor_email || l.actor_role}</td>
                    <td className="py-2.5 pr-3 font-mono text-zinc-600">{l.entity_type}</td>
                    <td className="py-2.5 pr-3 text-zinc-600">{l.restaurant_name || 'Platform'}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedAudit(l)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2 py-1 text-[11px] font-semibold"
                      >
                        <Eye className="h-3 w-3" /> View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Page {auditPage} of {auditTotalPages}</span>
            <div className="flex gap-2">
              <button type="button" disabled={auditPage <= 1} onClick={() => setAuditPage((p) => p - 1)} className="rounded-lg border border-zinc-200 px-3 py-1 disabled:opacity-40">Prev</button>
              <button type="button" disabled={auditPage >= auditTotalPages} onClick={() => setAuditPage((p) => p + 1)} className="rounded-lg border border-zinc-200 px-3 py-1 disabled:opacity-40">Next</button>
            </div>
          </div>
        </div>
      )}

      {/* 8. Security Configuration Review */}
      {section === 'config' && overview && (
        <div className="space-y-3">
          {overview.configChecks.map((c) => (
            <div key={c.key} className="rounded-2xl border border-zinc-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-zinc-900">{c.name}</h4>
                <StatusBadge tone={checkTone(c.status)}>{c.status}</StatusBadge>
              </div>
              <p className="mt-1 text-xs text-zinc-600">{c.explanation}</p>
              <div className="mt-3 grid gap-2 rounded-xl bg-stone-50 p-3 text-xs sm:grid-cols-2">
                <div><span className="font-semibold text-zinc-500">Actual Result:</span> {c.actualResult}</div>
                <div><span className="font-semibold text-zinc-500">Evidence:</span> {c.evidence}</div>
              </div>
              <p className="mt-2 text-xs text-zinc-500">Remediation: {c.remediation}</p>
            </div>
          ))}
        </div>
      )}

      {/* 9. Security System Health */}
      {section === 'health' && overview && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            { label: 'Security Event Writer', val: overview.systemHealth.securityEventWriter },
            { label: 'Audit Writer', val: overview.systemHealth.auditWriter },
            { label: 'Rate Limiter', val: overview.systemHealth.rateLimiter },
            { label: 'RLS Enforcement', val: overview.systemHealth.rlsEnforcement },
            { label: 'Database Engine', val: overview.systemHealth.databaseMode },
            { label: 'External SIEM / Monitoring', val: overview.systemHealth.externalMonitoring },
          ].map((h) => (
            <div key={h.label} className="rounded-2xl border border-zinc-200 bg-white p-5">
              <p className="text-xs font-medium text-zinc-500">{h.label}</p>
              <p className="mt-1 font-mono text-sm font-bold text-zinc-900">{h.val}</p>
            </div>
          ))}
        </div>
      )}

      {/* Event Detail Modal */}
      <Modal open={Boolean(selectedEvent)} onClose={() => setSelectedEvent(null)} title="Security Event Detail">
        {selectedEvent && (
          <div className="space-y-3 text-xs">
            <p className="font-mono font-bold text-zinc-900">{selectedEvent.event_type}</p>
            <p className="text-zinc-600">{selectedEvent.summary}</p>
            <pre className="max-h-64 overflow-auto rounded-xl bg-zinc-100 p-3 font-mono text-[11px]">
              {JSON.stringify(selectedEvent.metadata ?? {}, null, 2)}
            </pre>
          </div>
        )}
      </Modal>

      {/* Alert Investigation Modal */}
      <Modal open={Boolean(alertModal)} onClose={() => setAlertModal(null)} title="Security Alert Investigation" maxWidth="max-w-2xl">
        {alertModal && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-zinc-200 bg-stone-50 p-3">
              <p className="font-bold text-zinc-900">{alertModal.alert.title}</p>
              <p className="mt-1 text-zinc-600">{alertModal.alert.evidence_summary}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block font-semibold text-zinc-700">
                Status
                <select
                  value={nextAlertStatus}
                  onChange={(e) => setNextAlertStatus(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                >
                  <option value="new">New</option>
                  <option value="acknowledged">Acknowledged</option>
                  <option value="investigating">Investigating</option>
                  <option value="resolved">Resolved</option>
                  <option value="dismissed">Dismissed</option>
                </select>
              </label>
              <label className="block font-semibold text-zinc-700">
                Reason / Resolution Note {(nextAlertStatus === 'resolved' || nextAlertStatus === 'dismissed') ? '(Required)' : ''}
                <input
                  type="text"
                  value={alertReason}
                  onChange={(e) => setAlertReason(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
                />
              </label>
            </div>
            <label className="block font-semibold text-zinc-700">
              Investigation Notes
              <textarea
                rows={2}
                value={alertNotes}
                onChange={(e) => setAlertNotes(e.target.value)}
                className="mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs"
              />
            </label>
            <div className="max-h-36 overflow-auto rounded-xl border border-zinc-200 p-2.5">
              <p className="mb-1 font-semibold text-zinc-500">Status History</p>
              {alertModal.history.map((h) => (
                <p key={h.id} className="text-[11px] text-zinc-600">
                  {new Date(h.created_at).toLocaleString()} · {h.from_status ?? 'init'} → {h.to_status} ({h.actor_email || 'system'}) {h.note ? `— ${h.note}` : ''}
                </p>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAlertModal(null)} className="rounded-xl border border-zinc-200 px-3 py-2 font-semibold">Close</button>
              <button type="button" onClick={() => void updateAlertStatus()} className="rounded-xl bg-teal-700 px-4 py-2 font-semibold text-white">Save Update</button>
            </div>
          </div>
        )}
      </Modal>

      {/* Audit Detail Modal */}
      <Modal open={Boolean(selectedAudit)} onClose={() => setSelectedAudit(null)} title="Audit Record Detail" maxWidth="max-w-2xl">
        {selectedAudit && (
          <div className="space-y-3 text-xs">
            <p className="font-mono font-bold">{selectedAudit.action} · {selectedAudit.entity_type}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <pre className="max-h-60 overflow-auto rounded-xl bg-zinc-100 p-3 font-mono text-[11px]">
                {JSON.stringify(selectedAudit.before_data, null, 2)}
              </pre>
              <pre className="max-h-60 overflow-auto rounded-xl bg-zinc-100 p-3 font-mono text-[11px]">
                {JSON.stringify(selectedAudit.after_data, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
