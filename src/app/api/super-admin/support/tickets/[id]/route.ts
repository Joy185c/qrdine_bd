import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin();
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      throw new DomainError('Invalid ticket ID', 400, 'INVALID_ID');
    }

    const data = await withPlatformContext(async (db) => {
      const { rows: tRows } = await db.query(
        `SELECT st.*, r.name AS restaurant_name, r.slug AS restaurant_slug, r.email AS restaurant_email,
                u.email AS user_email, up.full_name AS user_name,
                o.token_number AS order_token_number
         FROM support_tickets st
         LEFT JOIN restaurants r ON r.id = st.restaurant_id
         LEFT JOIN users u ON u.id = st.user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         LEFT JOIN orders o ON o.id = st.order_id
         WHERE st.id = $1 LIMIT 1`,
        [id]
      );
      if (tRows.length === 0) throw new DomainError('Ticket not found', 404, 'TICKET_NOT_FOUND');

      const { rows: messages } = await db.query(
        `SELECT m.*, u.email AS sender_email, up.full_name AS sender_name
         FROM support_ticket_messages m
         LEFT JOIN users u ON u.id = m.sender_user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE m.ticket_id = $1
         ORDER BY m.created_at ASC`,
        [id]
      );

      return { ticket: tRows[0], messages };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
