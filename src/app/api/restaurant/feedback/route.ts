import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['feedback.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: feedback } = await db.query(
        `SELECT cf.*, o.token_number
         FROM customer_feedback cf
         LEFT JOIN orders o ON o.id = cf.order_id
         WHERE cf.restaurant_id = $1
         ORDER BY cf.created_at DESC LIMIT 50`,
        [ctx.restaurantId]
      );
      const { rows: complaints } = await db.query(
        `SELECT c.*, o.token_number
         FROM complaints c
         LEFT JOIN orders o ON o.id = c.order_id
         WHERE c.restaurant_id = $1
         ORDER BY c.created_at DESC LIMIT 50`,
        [ctx.restaurantId]
      );
      return { feedback, complaints };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const UpdateComplaintSchema = z.object({
  complaintId: z.string().uuid(),
  status: z.enum(['new', 'reviewing', 'replied', 'resolved', 'escalated']),
  resolutionNotes: z.string().max(500).optional(),
  replyMessage: z.string().max(500).optional(),
  isInternalNote: z.boolean().default(false),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['feedback.manage']);
    const body = UpdateComplaintSchema.parse(await req.json());

    await withTenantContext(ctx.restaurantId, async (db) => {
      await db.query(
        `UPDATE complaints SET status = $1, resolution_notes = COALESCE($2, resolution_notes), updated_at = NOW()
         WHERE restaurant_id = $3 AND id = $4`,
        [body.status, body.resolutionNotes ?? null, ctx.restaurantId, body.complaintId]
      );
      if (body.replyMessage?.trim()) {
        await db.query(
          `INSERT INTO complaint_messages (restaurant_id, complaint_id, sender_user_id, sender_role, is_internal_note, message)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [ctx.restaurantId, body.complaintId, ctx.userId, ctx.roleCode, body.isInternalNote, body.replyMessage.trim()]
        );
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
