import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';
import { sendSupportTicketReplyEmail } from '@/lib/email/mailer';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const status = (req.nextUrl.searchParams.get('status') ?? '').trim();
    const priority = (req.nextUrl.searchParams.get('priority') ?? '').trim();
    const category = (req.nextUrl.searchParams.get('category') ?? '').trim();
    const search = (req.nextUrl.searchParams.get('search') ?? '').trim().toLowerCase();
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 50) || 50));
    const offset = (page - 1) * limit;

    const data = await withPlatformContext(async (db) => {
      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM support_tickets st
         LEFT JOIN restaurants r ON r.id = st.restaurant_id
         WHERE ($1 = '' OR st.status = $1)
           AND ($2 = '' OR st.priority = $2)
           AND ($3 = '' OR st.category = $3)
           AND ($4 = '' OR LOWER(st.ticket_number) LIKE '%' || $4 || '%' OR LOWER(st.subject) LIKE '%' || $4 || '%' OR LOWER(COALESCE(r.name,'')) LIKE '%' || $4 || '%')`,
        [status, priority, category, search]
      );

      const { rows: tickets } = await db.query(
        `SELECT st.*, r.name AS restaurant_name, r.slug AS restaurant_slug,
                u.email AS user_email, up.full_name AS user_name,
                au.email AS assigned_to_email,
                (SELECT COUNT(*)::int FROM support_ticket_messages m WHERE m.ticket_id = st.id) AS message_count
         FROM support_tickets st
         LEFT JOIN restaurants r ON r.id = st.restaurant_id
         LEFT JOIN users u ON u.id = st.user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         LEFT JOIN users au ON au.id = st.assigned_to_user_id
         WHERE ($1 = '' OR st.status = $1)
           AND ($2 = '' OR st.priority = $2)
           AND ($3 = '' OR st.category = $3)
           AND ($4 = '' OR LOWER(st.ticket_number) LIKE '%' || $4 || '%' OR LOWER(st.subject) LIKE '%' || $4 || '%' OR LOWER(COALESCE(r.name,'')) LIKE '%' || $4 || '%')
         ORDER BY
           CASE st.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
           st.created_at DESC
         LIMIT $5 OFFSET $6`,
        [status, priority, category, search, limit, offset]
      );

      // Real DB Support Analytics
      const { rows: [analytics] } = await db.query<{
        total_tickets: string;
        open_tickets: string;
        overdue_tickets: string;
        resolved_tickets: string;
        avg_first_response_mins: string | null;
        avg_resolution_mins: string | null;
      }>(`
        SELECT
          COUNT(*)::text AS total_tickets,
          COUNT(*) FILTER (WHERE status IN ('open','pending','in_progress'))::text AS open_tickets,
          COUNT(*) FILTER (WHERE status IN ('open','pending','in_progress') AND due_at IS NOT NULL AND due_at < NOW())::text AS overdue_tickets,
          COUNT(*) FILTER (WHERE status IN ('resolved','closed'))::text AS resolved_tickets,
          ROUND(AVG(EXTRACT(EPOCH FROM (first_responded_at - created_at)) / 60.0) FILTER (WHERE first_responded_at IS NOT NULL))::text AS avg_first_response_mins,
          ROUND(AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 60.0) FILTER (WHERE resolved_at IS NOT NULL))::text AS avg_resolution_mins
        FROM support_tickets
      `);

      const { rows: categoryBreakdown } = await db.query(
        `SELECT category, COUNT(*)::int AS count FROM support_tickets GROUP BY category ORDER BY count DESC`
      );
      const { rows: priorityBreakdown } = await db.query(
        `SELECT priority, COUNT(*)::int AS count FROM support_tickets GROUP BY priority`
      );
      const { rows: admins } = await db.query(
        `SELECT u.id, u.email, up.full_name FROM users u LEFT JOIN user_profiles up ON up.user_id = u.id WHERE u.is_super_admin = TRUE`
      );

      const total = Number(cnt?.total ?? 0);
      return {
        tickets,
        analytics: {
          totalTickets: Number(analytics.total_tickets),
          openTickets: Number(analytics.open_tickets),
          overdueTickets: Number(analytics.overdue_tickets),
          resolvedTickets: Number(analytics.resolved_tickets),
          avgFirstResponseMinutes: analytics.avg_first_response_mins ? Number(analytics.avg_first_response_mins) : null,
          avgResolutionMinutes: analytics.avg_resolution_mins ? Number(analytics.avg_resolution_mins) : null,
          categoryBreakdown,
          priorityBreakdown,
        },
        admins,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const CreateTicketSchema = z.object({
  restaurantId: z.string().uuid().nullable().optional(),
  userId: z.string().uuid().nullable().optional(),
  linkedComplaintId: z.string().uuid().nullable().optional(),
  category: z.enum(['onboarding', 'billing', 'technical', 'order_issue', 'account', 'other']).default('other'),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  subject: z.string().min(3).max(160),
  description: z.string().min(3).max(2000),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = CreateTicketSchema.parse(await req.json());

    const created = await withPlatformContext(async (db) => {
      const ticketNum = `TKT-${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
      const slaHours = body.priority === 'urgent' ? 2 : body.priority === 'high' ? 6 : 24;

      const { rows: [ticket] } = await db.query<{ id: string; ticket_number: string }>(
        `INSERT INTO support_tickets (
           ticket_number, restaurant_id, user_id, linked_complaint_id,
           category, priority, status, subject, description, assigned_to_user_id, due_at
         ) VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, $8, $9, NOW() + make_interval(hours => $10::int))
         RETURNING *`,
        [
          ticketNum,
          body.restaurantId ?? null,
          body.userId ?? null,
          body.linkedComplaintId ?? null,
          body.category,
          body.priority,
          body.subject.trim(),
          body.description.trim(),
          ctx.userId,
          slaHours,
        ]
      );

      if (body.linkedComplaintId) {
        await db.query(`UPDATE complaints SET linked_ticket_id = $1, status = 'escalated', updated_at = NOW() WHERE id = $2`, [
          ticket.id,
          body.linkedComplaintId,
        ]);
      }

      await writeAuditLog(db, {
        restaurantId: body.restaurantId ?? null,
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'super_admin.ticket_created',
        entityType: 'support_ticket',
        entityId: ticket.id,
        afterData: { ticketNumber: ticket.ticket_number, category: body.category, priority: body.priority },
      });

      return ticket;
    });

    return NextResponse.json({ ok: true, ticket: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchTicketSchema = z.object({
  ticketId: z.string().uuid(),
  status: z.enum(['open', 'pending', 'in_progress', 'resolved', 'closed']).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assignedToUserId: z.string().uuid().nullable().optional(),
  replyMessage: z.string().max(2000).optional(),
  isInternalNote: z.boolean().default(false),
  sendEmail: z.boolean().default(true),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = PatchTicketSchema.parse(await req.json());

    const result = await withPlatformContext(async (db) => {
      const { rows } = await db.query<{
        id: string;
        ticket_number: string;
        restaurant_id: string | null;
        user_id: string | null;
        subject: string;
        status: string;
        first_responded_at: string | null;
      }>(`SELECT id, ticket_number, restaurant_id, user_id, subject, status, first_responded_at FROM support_tickets WHERE id = $1 FOR UPDATE`, [
        body.ticketId,
      ]);
      if (rows.length === 0) throw new DomainError('Ticket not found', 404, 'TICKET_NOT_FOUND');
      const t = rows[0];

      const nextStatus = body.status ?? t.status;
      await db.query(
        `UPDATE support_tickets SET
           status = $1,
           priority = COALESCE($2, priority),
           assigned_to_user_id = CASE WHEN $3::boolean THEN $4 ELSE assigned_to_user_id END,
           first_responded_at = CASE WHEN $5 AND first_responded_at IS NULL THEN NOW() ELSE first_responded_at END,
           resolved_at = CASE WHEN $1 = 'resolved' AND resolved_at IS NULL THEN NOW() ELSE resolved_at END,
           closed_at = CASE WHEN $1 = 'closed' AND closed_at IS NULL THEN NOW() ELSE closed_at END,
           updated_at = NOW()
         WHERE id = $6`,
        [
          nextStatus,
          body.priority ?? null,
          body.assignedToUserId !== undefined,
          body.assignedToUserId ?? null,
          Boolean(body.replyMessage?.trim() && !body.isInternalNote),
          t.id,
        ]
      );

      let emailStatus: 'sent' | 'failed' | 'skipped' | 'not_applicable' = 'not_applicable';

      if (body.replyMessage?.trim()) {
        let emailSent = false;
        if (!body.isInternalNote && body.sendEmail) {
          let recipientEmail: string | null = null;
          if (t.user_id) {
            const { rows: uRows } = await db.query<{ email: string | null }>(`SELECT email FROM users WHERE id = $1`, [t.user_id]);
            recipientEmail = uRows[0]?.email ?? null;
          } else if (t.restaurant_id) {
            const { rows: rRows } = await db.query<{ email: string | null }>(`SELECT email FROM restaurants WHERE id = $1`, [
              t.restaurant_id,
            ]);
            recipientEmail = rRows[0]?.email ?? null;
          }

          if (recipientEmail) {
            const mailRes = await sendSupportTicketReplyEmail({
              restaurantId: t.restaurant_id,
              to: recipientEmail,
              ticketNumber: t.ticket_number,
              subject: t.subject,
              replyMessage: body.replyMessage.trim(),
              db,
            });
            emailSent = mailRes.ok;
            emailStatus = mailRes.ok ? 'sent' : mailRes.provider === 'dev_log' ? 'skipped' : 'failed';
          }
        }

        await db.query(
          `INSERT INTO support_ticket_messages (
             ticket_id, sender_user_id, sender_role, is_internal_note, message, email_sent, email_delivery_status
           ) VALUES ($1, $2, 'super_admin', $3, $4, $5, $6)`,
          [t.id, ctx.userId, body.isInternalNote, body.replyMessage.trim(), emailSent, emailStatus]
        );
      }

      await writeAuditLog(db, {
        restaurantId: t.restaurant_id,
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: body.replyMessage?.trim()
          ? body.isInternalNote
            ? 'super_admin.ticket_internal_note'
            : 'super_admin.ticket_replied'
          : 'super_admin.ticket_updated',
        entityType: 'support_ticket',
        entityId: t.id,
        afterData: { status: nextStatus, priority: body.priority, emailStatus },
      });

      return { ok: true, emailStatus };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
