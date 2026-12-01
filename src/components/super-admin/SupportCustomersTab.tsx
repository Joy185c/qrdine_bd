'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  Users, UserCog, LifeBuoy, MessageSquareWarning, Megaphone, Search,
  Loader2, AlertCircle, Eye, Lock, Unlock, ShieldAlert, Send, Plus, ArrowUpRight,
} from 'lucide-react';
import { StatusBadge, orderStatusTone } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';

interface CustomerRow {
  id: string;
  email: string | null;
  phone: string | null;
  full_name: string | null;
  is_active: boolean;
  totp_enabled: boolean;
  email_verified_at: string | null;
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
  linked_restaurants: string;
  order_count: number;
  ticket_count: number;
}

interface StaffRow {
  membership_id: string;
  restaurant_id: string;
  restaurant_name: string;
  role_code: string;
  membership_status: string;
  email: string | null;
  phone: string | null;
  full_name: string | null;
  branch_codes: string | null;
  last_login_at: string | null;
}

interface TicketRow {
  id: string;
  ticket_number: string;
  restaurant_name: string | null;
  user_name: string | null;
  user_email: string | null;
  category: string;
  priority: string;
  status: string;
  subject: string;
  assigned_to_email: string | null;
  message_count: number;
  due_at: string | null;
  created_at: string;
}

interface TicketAnalytics {
  totalTickets: number;
  openTickets: number;
  overdueTickets: number;
  resolvedTickets: number;
  avgFirstResponseMinutes: number | null;
  avgResolutionMinutes: number | null;
  categoryBreakdown: Array<{ category: string; count: number }>;
}

interface ComplaintRow {
  id: string;
  restaurant_name: string;
  token_number: string | null;
  category: string;
  priority: string;
  status: string;
  subject: string;
  description: string;
  linked_ticket_number: string | null;
  created_at: string;
}

interface FeedbackRow {
  id: string;
  restaurant_name: string;
  token_number: string | null;
  food_rating: number;
  comment: string | null;
  created_at: string;
}

interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  target_scope: string;
  priority: string;
  scheduled_for: string;
  is_published: boolean;
  read_count: number;
  created_at: string;
}

export function SupportCustomersPanel({
  restaurants,
}: {
  restaurants: Array<{ id: string; name: string; slug: string }>;
}) {
  const [subTab, setSubTab] = useState<'customers' | 'staff' | 'tickets' | 'complaints' | 'announcements'>('customers');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Customers
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [custSearch, setCustSearch] = useState('');
  const [custStatus, setCustStatus] = useState('');
  const [custDetail, setCustDetail] = useState<Record<string, unknown> | null>(null);
  const [custModalOpen, setCustModalOpen] = useState(false);

  // Staff
  const [staffRows, setStaffRows] = useState<StaffRow[]>([]);
  const [staffRestFilter, setStaffRestFilter] = useState('');
  const [staffRoleFilter, setStaffRoleFilter] = useState('');
  const [staffSearch, setStaffSearch] = useState('');

  // Tickets + Analytics
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [analytics, setAnalytics] = useState<TicketAnalytics | null>(null);
  const [admins, setAdmins] = useState<Array<{ id: string; email: string; full_name: string | null }>>([]);
  const [tktStatus, setTktStatus] = useState('');
  const [tktPriority, setTktPriority] = useState('');
  const [tktSearch, setTktSearch] = useState('');
  const [newTktRestId, setNewTktRestId] = useState('');
  const [newTktCat, setNewTktCat] = useState<'onboarding' | 'billing' | 'technical' | 'order_issue' | 'account' | 'other'>('technical');
  const [newTktPri, setNewTktPri] = useState<'low' | 'normal' | 'high' | 'urgent'>('normal');
  const [newTktSubj, setNewTktSubj] = useState('');
  const [newTktDesc, setNewTktDesc] = useState('');

  // Ticket detail modal
  const [tktDetailOpen, setTktDetailOpen] = useState(false);
  const [tktDetail, setTktDetail] = useState<{
    ticket: TicketRow & { description: string; assigned_to_user_id: string | null };
    messages: Array<{
      id: string;
      sender_role: string;
      sender_email: string | null;
      is_internal_note: boolean;
      message: string;
      email_sent: boolean;
      email_delivery_status: string | null;
      created_at: string;
    }>;
  } | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyInternal, setReplyInternal] = useState(false);

  // Complaints & Feedback
  const [complaints, setComplaints] = useState<ComplaintRow[]>([]);
  const [feedback, setFeedback] = useState<FeedbackRow[]>([]);

  // Announcements
  const [announcements, setAnnouncements] = useState<AnnouncementRow[]>([]);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annScope, setAnnScope] = useState<'all' | 'selected'>('all');
  const [annPriority, setAnnPriority] = useState<'info' | 'warning' | 'urgent'>('info');
  const [annTargetRestId, setAnnTargetRestId] = useState('');

  const loadAll = useCallback(async () => {
    setErr('');
    try {
      const cQs = new URLSearchParams();
      if (custSearch.trim()) cQs.set('search', custSearch.trim());
      if (custStatus) cQs.set('status', custStatus);

      const sQs = new URLSearchParams();
      if (staffRestFilter) sQs.set('restaurantId', staffRestFilter);
      if (staffRoleFilter) sQs.set('roleCode', staffRoleFilter);
      if (staffSearch.trim()) sQs.set('search', staffSearch.trim());

      const tQs = new URLSearchParams();
      if (tktStatus) tQs.set('status', tktStatus);
      if (tktPriority) tQs.set('priority', tktPriority);
      if (tktSearch.trim()) tQs.set('search', tktSearch.trim());

      const [cRes, sRes, tRes, cpRes, aRes] = await Promise.all([
        fetch(`/api/super-admin/support/customers?${cQs.toString()}`),
        fetch(`/api/super-admin/support/staff?${sQs.toString()}`),
        fetch(`/api/super-admin/support/tickets?${tQs.toString()}`),
        fetch('/api/super-admin/support/complaints'),
        fetch('/api/super-admin/support/announcements'),
      ]);

      if (cRes.ok) {
        const cd = await cRes.json();
        setCustomers(cd.customers || []);
      }
      if (sRes.ok) {
        const sd = await sRes.json();
        setStaffRows(sd.staff || []);
      }
      if (tRes.ok) {
        const td = await tRes.json();
        setTickets(td.tickets || []);
        setAnalytics(td.analytics || null);
        setAdmins(td.admins || []);
      }
      if (cpRes.ok) {
        const cpd = await cpRes.json();
        setComplaints(cpd.complaints || []);
        setFeedback(cpd.feedback || []);
      }
      if (aRes.ok) {
        const ad = await aRes.json();
        setAnnouncements(ad.announcements || []);
      }
    } catch {
      setErr('Failed to load support & customer data');
    } finally {
      setLoading(false);
    }
  }, [custSearch, custStatus, staffRestFilter, staffRoleFilter, staffSearch, tktStatus, tktPriority, tktSearch]);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadAll();
    }, 0);
    return () => clearTimeout(id);
  }, [loadAll]);

  async function openCustomer(userId: string) {
    setCustModalOpen(true);
    setCustDetail(null);
    const res = await fetch(`/api/super-admin/support/customers?userId=${userId}`);
    if (res.ok) setCustDetail(await res.json());
  }

  async function customerAction(userId: string, action: 'activate' | 'deactivate' | 'unlock') {
    if (action === 'deactivate' && !window.confirm('Deactivate this account and revoke all active sessions?')) return;
    const reason = window.prompt(`Reason to ${action} account:`, `${action} via Super Admin support`);
    if (!reason) return;
    const res = await fetch('/api/super-admin/support/customers', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, userId, reason }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Account action failed');
    else {
      setMsg(`User account ${action}d.`);
      loadAll();
      if (custModalOpen) openCustomer(userId);
    }
  }

  async function grantSupportAccess(restaurantId: string) {
    const reason = window.prompt('Support access reason (4-hour time-limited grant):', 'Investigating tenant support ticket');
    if (!reason) return;
    const res = await fetch('/api/super-admin/support/customers', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'grant_support_access', restaurantId, hours: 4, reason }),
    });
    if (res.ok) {
      setMsg('4-hour time-limited support access granted & audited.');
      loadAll();
    }
  }

  async function staffAction(membershipId: string, action: 'disable_member' | 'enable_member' | 'revoke_sessions') {
    if (action === 'disable_member' && !window.confirm('Disable this staff membership?')) return;
    const reason = window.prompt('Audit reason:', `${action} via Super Admin oversight`);
    if (!reason) return;
    const res = await fetch('/api/super-admin/support/staff', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ membershipId, action, reason }),
    });
    if (res.ok) {
      setMsg(`Staff action (${action}) completed.`);
      loadAll();
    }
  }

  async function createTicket(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/support/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        restaurantId: newTktRestId || null,
        category: newTktCat,
        priority: newTktPri,
        subject: newTktSubj,
        description: newTktDesc,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Could not create ticket');
    else {
      setMsg(`Created ticket ${d.ticket.ticket_number}.`);
      setNewTktSubj('');
      setNewTktDesc('');
      loadAll();
    }
  }

  async function openTicket(ticketId: string) {
    setTktDetailOpen(true);
    setTktDetail(null);
    const res = await fetch(`/api/super-admin/support/tickets/${ticketId}`);
    if (res.ok) setTktDetail(await res.json());
  }

  async function updateOrReplyTicket(payload: Record<string, unknown>, closeAfter = false) {
    setErr('');
    setMsg('');
    const res = await fetch('/api/super-admin/support/tickets', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Ticket update failed');
    else {
      if (d.emailStatus && d.emailStatus !== 'not_applicable') {
        setMsg(`Ticket updated (Email delivery status: ${d.emailStatus}).`);
      } else {
        setMsg('Ticket updated.');
      }
      setReplyText('');
      loadAll();
      if (!closeAfter && payload.ticketId) openTicket(String(payload.ticketId));
    }
  }

  async function complaintAction(
    complaintId: string,
    action: 'update_status' | 'escalate_to_ticket',
    status?: string
  ) {
    const res = await fetch('/api/super-admin/support/complaints', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ complaintId, action, status }),
    });
    const d = await res.json();
    if (res.ok) {
      setMsg(action === 'escalate_to_ticket' ? `Escalated to ${d.ticketNumber || 'ticket'}.` : 'Complaint updated.');
      loadAll();
    }
  }

  async function createAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/super-admin/support/announcements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: annTitle,
        body: annBody,
        targetScope: annScope,
        targetRestaurantIds: annScope === 'selected' && annTargetRestId ? [annTargetRestId] : [],
        priority: annPriority,
      }),
    });
    if (res.ok) {
      setMsg('Announcement published.');
      setAnnTitle('');
      setAnnBody('');
      loadAll();
    }
  }

  async function toggleAnnouncement(announcementId: string, isPublished: boolean) {
    await fetch('/api/super-admin/support/announcements', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ announcementId, isPublished }),
    });
    loadAll();
  }

  if (loading) return <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />;

  return (
    <div className="space-y-6">
      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {err}
        </div>
      )}
      {msg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{msg}</div>}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5">
        {[
          { id: 'customers', label: `Owners & Customers (${customers.length})`, icon: Users },
          { id: 'staff', label: `Staff Directory (${staffRows.length})`, icon: UserCog },
          { id: 'tickets', label: `Support Tickets (${tickets.length})`, icon: LifeBuoy },
          { id: 'complaints', label: `Complaints (${complaints.length})`, icon: MessageSquareWarning },
          { id: 'announcements', label: `Announcements (${announcements.length})`, icon: Megaphone },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition ${
                subTab === t.id ? 'bg-[#C2410C] text-white' : 'bg-white text-zinc-700 hover:bg-zinc-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. Owners & Customers Directory */}
      {subTab === 'customers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 rounded-2xl border border-zinc-200 bg-white p-3">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-400" />
              <input
                value={custSearch}
                onChange={(e) => setCustSearch(e.target.value)}
                placeholder="Search name, email, phone, or restaurant..."
                className="h-9 w-full rounded-xl border border-zinc-300 pl-9 pr-3 text-xs"
              />
            </div>
            <select value={custStatus} onChange={(e) => setCustStatus(e.target.value)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
              <option value="">All Accounts</option>
              <option value="active">Active</option>
              <option value="locked">Locked</option>
              <option value="disabled">Disabled</option>
            </select>
          </div>

          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 font-semibold uppercase text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5">User / Contact</th>
                    <th className="px-4 py-2.5">Linked Restaurants</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Activity</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {customers.map((c) => {
                    const isLocked = Boolean(c.locked_until && new Date(c.locked_until) > new Date());
                    return (
                      <tr key={c.id}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-zinc-900">{c.full_name || c.email}</p>
                          <p className="font-mono text-zinc-500">
                            {c.email} · {c.phone || '—'}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-zinc-700">{c.linked_restaurants || 'Registered Customer'}</td>
                        <td className="px-4 py-3">
                          <StatusBadge tone={!c.is_active ? 'danger' : isLocked ? 'warning' : 'success'}>
                            {!c.is_active ? 'disabled' : isLocked ? 'locked' : 'active'}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-3 font-mono text-zinc-600">
                          {c.order_count} orders · {c.ticket_count} tickets
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <button
                              onClick={() => openCustomer(c.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 font-semibold text-zinc-700 hover:bg-zinc-50"
                            >
                              <Eye className="h-3 w-3" />
                              Profile
                            </button>
                            {isLocked && (
                              <button
                                onClick={() => customerAction(c.id, 'unlock')}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 px-2.5 py-1 font-semibold text-amber-800"
                              >
                                <Unlock className="h-3 w-3" />
                                Unlock
                              </button>
                            )}
                            {c.is_active ? (
                              <button
                                onClick={() => customerAction(c.id, 'deactivate')}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 font-semibold text-rose-700"
                              >
                                <Lock className="h-3 w-3" />
                                Deactivate
                              </button>
                            ) : (
                              <button
                                onClick={() => customerAction(c.id, 'activate')}
                                className="rounded-lg bg-emerald-700 px-2.5 py-1 font-semibold text-white"
                              >
                                Activate
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 2. Platform Staff Directory */}
      {subTab === 'staff' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 rounded-2xl border border-zinc-200 bg-white p-3">
            <input
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
              placeholder="Search staff name, email, or restaurant..."
              className="h-9 min-w-[200px] flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <select value={staffRestFilter} onChange={(e) => setStaffRestFilter(e.target.value)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
              <option value="">All Restaurants</option>
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <select value={staffRoleFilter} onChange={(e) => setStaffRoleFilter(e.target.value)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
              <option value="">All Roles</option>
              <option value="owner">Owner</option>
              <option value="manager">Manager</option>
              <option value="cashier">Cashier</option>
              <option value="kitchen">Kitchen</option>
              <option value="waiter">Waiter</option>
            </select>
          </div>

          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 font-semibold uppercase text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5">Staff Member</th>
                    <th className="px-4 py-2.5">Restaurant / Branches</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Oversight</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {staffRows.map((s) => (
                    <tr key={s.membership_id}>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-zinc-900">{s.full_name || s.email}</p>
                        <p className="font-mono text-zinc-500">{s.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-zinc-800">{s.restaurant_name}</p>
                        <p className="font-mono text-[11px] text-zinc-500">Branches: {s.branch_codes || 'MAIN'}</p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone="accent">{s.role_code}</StatusBadge>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={s.membership_status === 'active' ? 'success' : 'danger'}>
                          {s.membership_status}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            onClick={() => staffAction(s.membership_id, 'revoke_sessions')}
                            className="rounded-lg border border-zinc-200 px-2.5 py-1 font-semibold text-zinc-700 hover:bg-zinc-50"
                          >
                            Revoke Sessions
                          </button>
                          {s.membership_status === 'active' ? (
                            <button
                              onClick={() => staffAction(s.membership_id, 'disable_member')}
                              className="rounded-lg border border-rose-200 px-2.5 py-1 font-semibold text-rose-700"
                            >
                              Disable
                            </button>
                          ) : (
                            <button
                              onClick={() => staffAction(s.membership_id, 'enable_member')}
                              className="rounded-lg bg-emerald-700 px-2.5 py-1 font-semibold text-white"
                            >
                              Enable
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. Support Tickets & Analytics */}
      {subTab === 'tickets' && (
        <div className="space-y-6">
          {analytics && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-zinc-200 bg-white p-4">
                <p className="text-xs text-zinc-500">Total / Open Tickets</p>
                <p className="mt-1 font-mono text-xl font-bold text-zinc-900">
                  {analytics.totalTickets} ({analytics.openTickets} open)
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-4">
                <p className="text-xs text-zinc-500">Overdue / Resolved</p>
                <p className="mt-1 font-mono text-xl font-bold text-amber-700">
                  {analytics.overdueTickets} overdue · {analytics.resolvedTickets} resolved
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-4">
                <p className="text-xs text-zinc-500">Avg First Response / Resolution</p>
                <p className="mt-1 font-mono text-base font-bold text-zinc-900">
                  {analytics.avgFirstResponseMinutes ?? '—'}m / {analytics.avgResolutionMinutes ?? '—'}m
                </p>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-4">
                <p className="text-xs text-zinc-500">Top Categories</p>
                <p className="mt-1 text-xs text-zinc-700">
                  {analytics.categoryBreakdown.length === 0
                    ? 'No tickets yet'
                    : analytics.categoryBreakdown.map((c) => `${c.category} (${c.count})`).join(', ')}
                </p>
              </div>
            </div>
          )}

          {/* Create Ticket */}
          <form onSubmit={createTicket} className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-xs font-bold uppercase text-zinc-500">Create Support Ticket</p>
            <div className="grid gap-2 sm:grid-cols-4">
              <select value={newTktRestId} onChange={(e) => setNewTktRestId(e.target.value)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
                <option value="">Platform / General</option>
                {restaurants.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <select value={newTktCat} onChange={(e) => setNewTktCat(e.target.value as typeof newTktCat)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
                <option value="onboarding">Onboarding</option>
                <option value="billing">Billing</option>
                <option value="technical">Technical</option>
                <option value="order_issue">Order Issue</option>
                <option value="account">Account</option>
                <option value="other">Other</option>
              </select>
              <select value={newTktPri} onChange={(e) => setNewTktPri(e.target.value as typeof newTktPri)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
              <input
                required
                placeholder="Ticket subject"
                value={newTktSubj}
                onChange={(e) => setNewTktSubj(e.target.value)}
                className="h-9 rounded-xl border border-zinc-300 px-3 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <input
                required
                placeholder="Describe issue or request..."
                value={newTktDesc}
                onChange={(e) => setNewTktDesc(e.target.value)}
                className="h-9 flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
              />
              <button type="submit" className="inline-flex h-9 items-center gap-1 rounded-xl bg-[#C2410C] px-4 text-xs font-semibold text-white">
                <Plus className="h-3.5 w-3.5" />
                Create Ticket
              </button>
            </div>
          </form>

          {/* Ticket Filters + Table */}
          <div className="flex flex-wrap gap-2 rounded-2xl border border-zinc-200 bg-white p-3">
            <input
              value={tktSearch}
              onChange={(e) => setTktSearch(e.target.value)}
              placeholder="Search ticket #, subject, or restaurant..."
              className="h-9 min-w-[200px] flex-1 rounded-xl border border-zinc-300 px-3 text-xs"
            />
            <select value={tktStatus} onChange={(e) => setTktStatus(e.target.value)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
              <option value="">All Statuses</option>
              <option value="open">Open</option>
              <option value="pending">Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
            <select value={tktPriority} onChange={(e) => setTktPriority(e.target.value)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
              <option value="">All Priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </div>

          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 font-semibold uppercase text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5">Ticket</th>
                    <th className="px-4 py-2.5">Tenant / User</th>
                    <th className="px-4 py-2.5">Priority</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {tickets.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-zinc-400">
                        No support tickets match the current filter.
                      </td>
                    </tr>
                  ) : (
                    tickets.map((t) => (
                      <tr key={t.id}>
                        <td className="px-4 py-3">
                          <p className="font-mono font-bold text-zinc-900">{t.ticket_number}</p>
                          <p className="font-medium text-zinc-800">{t.subject}</p>
                        </td>
                        <td className="px-4 py-3 text-zinc-600">
                          {t.restaurant_name || 'Platform'} · {t.user_email || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge tone={t.priority === 'urgent' || t.priority === 'high' ? 'danger' : 'info'}>
                            {t.priority}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge tone={orderStatusTone(t.status)}>{t.status.replace('_', ' ')}</StatusBadge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => openTicket(t.id)}
                            className="rounded-lg bg-zinc-900 px-3 py-1.5 font-semibold text-white"
                          >
                            Open ({t.message_count})
                          </button>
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

      {/* 4. Complaints & Feedback */}
      {subTab === 'complaints' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="text-sm font-bold text-zinc-900">Restaurant Complaints ({complaints.length})</h3>
            <div className="mt-3 space-y-2.5 text-xs">
              {complaints.length === 0 ? (
                <p className="text-zinc-400">No complaints recorded.</p>
              ) : (
                complaints.map((c) => (
                  <div key={c.id} className="rounded-xl border border-zinc-100 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-zinc-900">
                          {c.restaurant_name} {c.token_number ? `· #${c.token_number}` : ''} — {c.subject}
                        </p>
                        <p className="mt-1 text-zinc-600">{c.description}</p>
                      </div>
                      <StatusBadge tone={orderStatusTone(c.status)}>{c.status}</StatusBadge>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {!c.linked_ticket_number ? (
                        <button
                          onClick={() => complaintAction(c.id, 'escalate_to_ticket')}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#C2410C] px-2.5 py-1 font-semibold text-white"
                        >
                          <ArrowUpRight className="h-3 w-3" />
                          Escalate to Ticket
                        </button>
                      ) : (
                        <span className="font-mono text-[11px] text-zinc-500">Ticket: {c.linked_ticket_number}</span>
                      )}
                      {c.status !== 'resolved' && (
                        <button
                          onClick={() => complaintAction(c.id, 'update_status', 'resolved')}
                          className="rounded-lg border border-zinc-200 px-2.5 py-1 font-semibold text-zinc-700"
                        >
                          Mark Resolved
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="text-sm font-bold text-zinc-900">Recent Customer Feedback ({feedback.length})</h3>
            <div className="mt-3 space-y-2 text-xs">
              {feedback.length === 0 ? (
                <p className="text-zinc-400">No customer feedback submitted yet.</p>
              ) : (
                feedback.map((f) => (
                  <div key={f.id} className="rounded-xl border border-zinc-100 p-3">
                    <div className="flex justify-between font-semibold text-zinc-900">
                      <span>{f.restaurant_name} {f.token_number ? `· #${f.token_number}` : ''}</span>
                      <span className="font-mono text-[#C2410C]">{f.food_rating}/5 ★</span>
                    </div>
                    {f.comment && <p className="mt-1 text-zinc-600">{f.comment}</p>}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5. Platform Announcements */}
      {subTab === 'announcements' && (
        <div className="space-y-6">
          <form onSubmit={createAnnouncement} className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="text-sm font-bold text-zinc-900">Publish Platform Announcement</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                required
                placeholder="Announcement title"
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                className="h-9 rounded-xl border border-zinc-300 px-3 text-xs sm:col-span-2"
              />
              <select value={annPriority} onChange={(e) => setAnnPriority(e.target.value as typeof annPriority)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="urgent">Urgent</option>
              </select>
              <select value={annScope} onChange={(e) => setAnnScope(e.target.value as 'all' | 'selected')} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
                <option value="all">Target All Restaurants</option>
                <option value="selected">Selected Restaurant</option>
              </select>
              {annScope === 'selected' && (
                <select value={annTargetRestId} onChange={(e) => setAnnTargetRestId(e.target.value)} className="h-9 rounded-xl border border-zinc-300 px-3 text-xs">
                  <option value="">Select restaurant...</option>
                  {restaurants.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <textarea
              required
              rows={2}
              placeholder="Notice message to restaurant owners & staff..."
              value={annBody}
              onChange={(e) => setAnnBody(e.target.value)}
              className="w-full rounded-xl border border-zinc-300 p-3 text-xs"
            />
            <div className="flex justify-end">
              <button type="submit" className="min-h-[38px] rounded-xl bg-[#C2410C] px-4 text-xs font-semibold text-white">
                Publish Announcement
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {announcements.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white p-4 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-zinc-900">{a.title}</span>
                    <StatusBadge tone={a.priority === 'urgent' ? 'danger' : a.priority === 'warning' ? 'warning' : 'info'}>
                      {a.priority}
                    </StatusBadge>
                    <span className="font-mono text-zinc-500">Reads: {a.read_count}</span>
                  </div>
                  <p className="mt-1 text-zinc-600">{a.body}</p>
                </div>
                <button
                  onClick={() => toggleAnnouncement(a.id, !a.is_published)}
                  className={`rounded-lg px-3 py-1.5 font-semibold ${
                    a.is_published ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-600'
                  }`}
                >
                  {a.is_published ? 'Published' : 'Archived'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Customer Profile Modal */}
      <Modal open={custModalOpen} onClose={() => setCustModalOpen(false)} title="Customer / Owner Profile" maxWidth="max-w-2xl">
        {!custDetail ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
              <p className="font-bold text-zinc-900">
                {(custDetail.user as CustomerRow).full_name || (custDetail.user as CustomerRow).email}
              </p>
              <p className="font-mono text-zinc-600">
                {(custDetail.user as CustomerRow).email} · {(custDetail.user as CustomerRow).phone || '—'}
              </p>
            </div>
            {(custDetail.restaurants as Array<{ id: string; name: string; role_code: string; plan_name: string | null }>).length > 0 && (
              <div className="space-y-2">
                <p className="font-bold uppercase text-zinc-500">Linked Restaurants</p>
                {(custDetail.restaurants as Array<{ id: string; name: string; role_code: string; plan_name: string | null }>).map((r) => (
                  <div key={r.id} className="flex items-center justify-between rounded-xl border border-zinc-100 p-2.5">
                    <span>
                      <strong>{r.name}</strong> ({r.role_code}) · {r.plan_name || 'No Plan'}
                    </span>
                    <button
                      onClick={() => grantSupportAccess(r.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 font-semibold text-zinc-700"
                    >
                      <ShieldAlert className="h-3 w-3" />
                      4h Support Access
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Ticket Detail & Conversation Modal */}
      <Modal
        open={tktDetailOpen}
        onClose={() => setTktDetailOpen(false)}
        title={tktDetail ? `${tktDetail.ticket.ticket_number} — ${tktDetail.ticket.subject}` : 'Support Ticket'}
        maxWidth="max-w-3xl"
      >
        {!tktDetail ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-[#C2410C]" />
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
              <div>
                <p className="font-semibold text-zinc-900">
                  {tktDetail.ticket.restaurant_name || 'Platform'} · {tktDetail.ticket.user_email || 'No email'}
                </p>
                <p className="mt-1 text-zinc-600">{tktDetail.ticket.description}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={tktDetail.ticket.status}
                  onChange={(e) =>
                    updateOrReplyTicket({ ticketId: tktDetail.ticket.id, status: e.target.value })
                  }
                  className="h-8 rounded-lg border border-zinc-300 bg-white px-2"
                >
                  <option value="open">Open</option>
                  <option value="pending">Pending</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
                <select
                  value={tktDetail.ticket.assigned_to_user_id || ''}
                  onChange={(e) =>
                    updateOrReplyTicket({
                      ticketId: tktDetail.ticket.id,
                      assignedToUserId: e.target.value || null,
                    })
                  }
                  className="h-8 rounded-lg border border-zinc-300 bg-white px-2"
                >
                  <option value="">Unassigned</option>
                  {admins.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.full_name || a.email}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="max-h-60 space-y-2 overflow-y-auto rounded-xl border border-zinc-100 p-3">
              {tktDetail.messages.length === 0 ? (
                <p className="text-zinc-400">No replies or internal notes yet.</p>
              ) : (
                tktDetail.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl border p-3 ${
                      m.is_internal_note ? 'border-amber-200 bg-amber-50' : 'border-zinc-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-zinc-900">
                        {m.is_internal_note ? 'Internal Admin Note' : 'Customer-Visible Reply'} · {m.sender_email || m.sender_role}
                      </span>
                      <span className="font-mono text-zinc-500">
                        {!m.is_internal_note && m.email_delivery_status ? `email: ${m.email_delivery_status} · ` : ''}
                        {new Date(m.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-zinc-800">{m.message}</p>
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!replyText.trim()) return;
                updateOrReplyTicket({
                  ticketId: tktDetail.ticket.id,
                  replyMessage: replyText,
                  isInternalNote: replyInternal,
                  status: replyInternal ? tktDetail.ticket.status : 'in_progress',
                });
              }}
              className="space-y-2"
            >
              <textarea
                required
                rows={3}
                placeholder={replyInternal ? 'Write internal admin note (hidden from customer)...' : 'Write customer-visible reply...'}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                className="w-full rounded-xl border border-zinc-300 p-3 text-xs"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 font-medium text-zinc-700">
                  <input
                    type="checkbox"
                    checked={replyInternal}
                    onChange={(e) => setReplyInternal(e.target.checked)}
                  />
                  Internal Admin Note only (do not email or show customer)
                </label>
                <button
                  type="submit"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-4 text-xs font-semibold text-white"
                >
                  <Send className="h-3.5 w-3.5" />
                  {replyInternal ? 'Save Internal Note' : 'Send Reply'}
                </button>
              </div>
            </form>
          </div>
        )}
      </Modal>
    </div>
  );
}
