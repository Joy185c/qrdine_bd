import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/session';
import { withPlatformContext, withTenantContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { ensureTenantCustomerProfile } from '@/lib/customers/identity';
import { triggerSeatBookingConfirmedEmail } from '@/lib/email/rules';

export async function GET() {
  try {
    const ctx = await requireAuth();
    const bookings = await withPlatformContext(async (db) => {
      const { rows } = await db.query(
        `SELECT r.id, r.restaurant_id, rest.name AS restaurant_name, rest.slug AS restaurant_slug,
                r.customer_name, r.customer_phone, r.party_size, r.reserved_for, r.duration_minutes,
                r.status, r.notes, t.table_number, t.display_name AS table_name, r.created_at
         FROM reservations r
         JOIN restaurants rest ON rest.id = r.restaurant_id
         LEFT JOIN restaurant_tables t ON t.id = r.table_id
         WHERE r.customer_user_id = $1
         ORDER BY r.reserved_for DESC
         LIMIT 50`,
        [ctx.userId]
      );
      return rows;
    });
    return NextResponse.json({ bookings });
  } catch (err) {
    return handleApiError(err);
  }
}

const CreateCustomerBookingSchema = z.object({
  restaurantId: z.string().uuid(),
  partySize: z.number().int().min(1).max(30),
  reservedFor: z.string().min(8),
  durationMinutes: z.number().int().min(30).max(240).default(90),
  notes: z.string().max(240).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth();
    const body = CreateCustomerBookingSchema.parse(await req.json());

    const created = await withTenantContext(body.restaurantId, async (db) => {
      const { rows: [rest] } = await db.query<{ id: string; onboarding_status: string }>(
        `SELECT id, onboarding_status FROM restaurants WHERE id = $1 LIMIT 1`,
        [body.restaurantId]
      );
      if (!rest || rest.onboarding_status !== 'approved') {
        throw new DomainError('Restaurant not available for bookings.', 404, 'RESTAURANT_NOT_FOUND');
      }

      const { rows: [u] } = await db.query<{ phone: string | null }>(
        `SELECT phone FROM users WHERE id = $1 LIMIT 1`,
        [ctx.userId]
      );
      const { customerId } = await ensureTenantCustomerProfile(db, {
        restaurantId: body.restaurantId,
        userId: ctx.userId,
        displayName: ctx.fullName,
        phone: u?.phone ?? null,
        email: ctx.email,
      });

      const { rows: [rsv] } = await db.query<{ id: string }>(
        `INSERT INTO reservations (
           restaurant_id, customer_user_id, customer_id, customer_name, customer_phone,
           party_size, reserved_for, duration_minutes, status, notes
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8, 'confirmed', $9)
         RETURNING *`,
        [
          body.restaurantId,
          ctx.userId,
          customerId,
          ctx.fullName || 'Verified Guest',
          u?.phone || 'N/A',
          body.partySize,
          body.reservedFor,
          body.durationMinutes,
          body.notes?.trim() || null,
        ]
      );

      await db.query(
        `UPDATE customers SET last_booking_at = NOW(), updated_at = NOW() WHERE restaurant_id = $1 AND id = $2`,
        [body.restaurantId, customerId]
      );

      try {
        await triggerSeatBookingConfirmedEmail(db, {
          restaurantId: body.restaurantId,
          reservationId: rsv.id,
        });
      } catch (emailErr) {
        console.error('[Email Trigger Error]', emailErr instanceof Error ? emailErr.message : 'seat_booking.confirmed');
      }

      return rsv;
    });

    return NextResponse.json({ ok: true, booking: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
