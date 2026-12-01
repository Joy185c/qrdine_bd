import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const status = (req.nextUrl.searchParams.get('status') ?? '').trim();
    const priority = (req.nextUrl.searchParams.get('priority') ?? '').trim();
    const restaurantId = (req.nextUrl.searchParams.get('restaurantId') ?? '').trim();

    const data = await withPlatformContext(async (db) => {
      const { rows: complaints } = await db.query(
        `SELECT c.*, r.name AS restaurant_name, r.slug AS restaurant_slug,
                o.token_number, u.email AS customer_email, up.full_name AS customer_name,
                st.ticket_number AS linked_ticket_number
         FROM complaints c
         JOIN restaurants r ON r.id = c.restaurant_id
         LEFT JOIN orders o ON o.id = c.order_id
         LEFT JOIN users u ON u.id = c.customer_user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         LEFT JOIN support_tickets st ON st.id = c.linked_ticket_id
         WHERE ($1 = '' OR c.status = $1)
           AND ($2 = '' OR c.priority = $2)
           AND ($3 = '' OR c.restaurant_id::text = $3)
         ORDER BY
           CASE c.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
           c.created_at DESC
         LIMIT 60`,
        [status, priority, restaurantId]
      );

      const { rows: feedback } = await db.query(
        `SELECT cf.*, r.name AS restaurant_name, o.token_number
         FROM customer_feedback cf
         JOIN restaurants r ON r.id = cf.restaurant_id
         LEFT JOIN orders o ON o.id = cf.order_id
         WHERE ($1 = '' OR cf.restaurant_id::text = $1)
         ORDER BY cf.created_at DESC LIMIT 40`,
        [restaurantId]
      );

      return { complaints, feedback };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchComplaintSchema = z.object({
  complaintId: z.string().uuid(),
  action: z.enum(['update_status', 'escalate_to_ticket']),
  status: z.enum(['new', 'reviewing', 'replied', 'resolved', 'escalated']).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  resolutionNotes: z.string().max(500).optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = PatchComplaintSchema.parse(await req.json());

    const result = await withPlatformContext(async (db) => {
      const { rows } = await db.query<{
        id: string;
        restaurant_id: string;
        branch_id: string | null;
        order_id: string | null;
        customer_user_id: string | null;
        priority: string;
        subject: string;
        description: string;
        linked_ticket_id: string | null;
      }>(`SELECT * FROM complaints WHERE id = $1 LIMIT 1`, [body.complaintId]);
      if (rows.length === 0) throw new DomainError('Complaint not found', 404, 'NOT_FOUND');
      const c = rows[0];

      if (body.action === 'escalate_to_ticket') {
        if (c.linked_ticket_id) {
          return { ok: true, alreadyLinked: true, ticketId: c.linked_ticket_id };
        }
        const ticketNum = `TKT-${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
        const { rows: [t] } = await db.query<{ id: string; ticket_number: string }>(
          `INSERT INTO support_tickets (
             ticket_number, restaurant_id, branch_id, user_id, linked_complaint_id, order_id,
             category, priority, status, subject, description, assigned_to_user_id, due_at
           ) VALUES ($1, $2, $3, $4, $5, $6, 'order_issue', $7, 'open', $8, $9, $10, NOW() + INTERVAL '6 hours')
           RETURNING id, ticket_number`,
          [
            ticketNum,
            c.restaurant_id,
            c.branch_id,
            c.customer_user_id,
            c.id,
            c.order_id,
            c.priority,
            c.subject,
            c.description,
            ctx.userId,
          ]
        );
        await db.query(
          `UPDATE complaints SET linked_ticket_id = $1, status = 'escalated', updated_at = NOW() WHERE id = $2`,
          [t.id, c.id]
        );
        await writeAuditLog(db, {
          restaurantId: c.restaurant_id,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.complaint_escalated',
          entityType: 'complaint',
          entityId: c.id,
          afterData: { ticketId: t.id, ticketNumber: t.ticket_number },
        });
        return { ok: true, ticketId: t.id, ticketNumber: t.ticket_number };
      }

      await db.query(
        `UPDATE complaints SET
           status = COALESCE($1, status),
           priority = COALESCE($2, priority),
           resolution_notes = COALESCE($3, resolution_notes),
           updated_at = NOW()
         WHERE id = $4`,
        [body.status ?? null, body.priority ?? null, body.resolutionNotes ?? null, c.id]
      );
      await writeAuditLog(db, {
        restaurantId: c.restaurant_id,
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'super_admin.complaint_updated',
        entityType: 'complaint',
        entityId: c.id,
        afterData: { status: body.status, priority: body.priority },
      });
      return { ok: true };
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
