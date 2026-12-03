import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { triggerSeatBookingConfirmedEmail } from '@/lib/email/rules';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['tables.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: reservations } = await db.query(
        `SELECT r.*, t.table_number, t.display_name AS table_name
         FROM reservations r
         LEFT JOIN restaurant_tables t ON t.id = r.table_id
         WHERE r.restaurant_id = $1
         ORDER BY r.reserved_for ASC LIMIT 50`,
        [ctx.restaurantId]
      );
      const { rows: waitlist } = await db.query(
        `SELECT * FROM waitlist_entries WHERE restaurant_id = $1 AND status IN ('waiting','notified') ORDER BY created_at ASC`,
        [ctx.restaurantId]
      );
      return { reservations, waitlist };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const ReservationPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_reservation'),
    tableId: z.string().uuid().nullable().optional(),
    customerName: z.string().min(2).max(100),
    customerPhone: z.string().min(6).max(24),
    partySize: z.number().int().min(1).max(30),
    reservedFor: z.string(),
    durationMinutes: z.number().int().min(30).max(240).default(90),
    notes: z.string().max(240).optional(),
  }),
  z.object({
    action: z.literal('add_waitlist'),
    customerName: z.string().min(2).max(100),
    customerPhone: z.string().min(6).max(24),
    partySize: z.number().int().min(1).max(30),
    estimatedWaitMinutes: z.number().int().min(5).max(180).default(20),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['tables.manage']);
    const body = ReservationPostSchema.parse(await req.json());

    const created = await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'add_waitlist') {
        const { rows: [wl] } = await db.query(
          `INSERT INTO waitlist_entries (restaurant_id, customer_name, customer_phone, party_size, estimated_wait_minutes)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [ctx.restaurantId, body.customerName.trim(), body.customerPhone.trim(), body.partySize, body.estimatedWaitMinutes]
        );
        return wl;
      }

      if (body.tableId) {
        // Server-side overlapping reservation validation
        const { rows: conflicts } = await db.query(
          `SELECT id FROM reservations
           WHERE restaurant_id = $1 AND table_id = $2
             AND status NOT IN ('cancelled', 'completed', 'no_show')
             AND reserved_for < ($3::timestamptz + ($4 || ' minutes')::interval)
             AND (reserved_for + (duration_minutes || ' minutes')::interval) > $3::timestamptz`,
          [ctx.restaurantId, body.tableId, body.reservedFor, body.durationMinutes]
        );
        if (conflicts.length > 0) {
          throw new DomainError('Selected table already has an overlapping reservation at this time.', 409, 'TABLE_TIME_OVERLAP');
        }
      }

      const { rows: [res] } = await db.query<{ id: string }>(
        `INSERT INTO reservations (restaurant_id, table_id, customer_name, customer_phone, party_size, reserved_for, duration_minutes, status, notes)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7, 'confirmed', $8) RETURNING *`,
        [ctx.restaurantId, body.tableId ?? null, body.customerName.trim(), body.customerPhone.trim(), body.partySize, body.reservedFor, body.durationMinutes, body.notes ?? null]
      );

      try {
        await triggerSeatBookingConfirmedEmail(db, {
          restaurantId: ctx.restaurantId,
          reservationId: res.id,
        });
      } catch (emailErr) {
        console.error('[Email Trigger Error]', emailErr instanceof Error ? emailErr.message : 'seat_booking.confirmed');
      }

      return res;
    });

    return NextResponse.json({ ok: true, created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const ReservationPatchSchema = z.object({
  type: z.enum(['reservation', 'waitlist']),
  id: z.string().uuid(),
  status: z.string(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['tables.manage']);
    const body = ReservationPatchSchema.parse(await req.json());

    await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.type === 'reservation') {
        await db.query(
          `UPDATE reservations SET status = $1 WHERE restaurant_id = $2 AND id = $3`,
          [body.status, ctx.restaurantId, body.id]
        );
        if (body.status === 'confirmed') {
          try {
            await triggerSeatBookingConfirmedEmail(db, {
              restaurantId: ctx.restaurantId,
              reservationId: body.id,
            });
          } catch (emailErr) {
            console.error('[Email Trigger Error]', emailErr instanceof Error ? emailErr.message : 'seat_booking.confirmed');
          }
        }
      } else {
        await db.query(
          `UPDATE waitlist_entries SET status = $1 WHERE restaurant_id = $2 AND id = $3`,
          [body.status, ctx.restaurantId, body.id]
        );
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
