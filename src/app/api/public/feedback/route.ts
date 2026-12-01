import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthContext } from '@/lib/auth/session';
import { withPublicContext, withTenantContext } from '@/lib/db';
import { hmacSha256 } from '@/lib/utils';
import { env } from '@/lib/env';
import { handleApiError, DomainError } from '@/lib/api-helpers';

const FeedbackSchema = z.object({
  mode: z.enum(['feedback', 'complaint']).default('feedback'),
  restaurantId: z.string().uuid(),
  orderAccessToken: z.string().optional(),
  foodRating: z.number().int().min(1).max(5).optional(),
  serviceRating: z.number().int().min(1).max(5).optional(),
  delayRating: z.number().int().min(1).max(5).optional(),
  category: z.enum(['delay', 'food_quality', 'missing_item', 'payment', 'staff_service', 'other']).default('other'),
  subject: z.string().max(140).optional(),
  comment: z.string().min(3).max(1000),
});

export async function POST(req: NextRequest) {
  try {
    const body = FeedbackSchema.parse(await req.json());
    const authCtx = await getAuthContext();

    let verifiedOrderId: string | null = null;
    if (body.orderAccessToken) {
      const tokenHash = hmacSha256(env.orderTokenSecret, body.orderAccessToken);
      const ordAuth = await withPublicContext(async (db) => {
        const { rows } = await db.query<{ restaurant_id: string; order_id: string }>(
          `SELECT restaurant_id, order_id FROM resolve_order_access_token($1)`,
          [tokenHash]
        );
        return rows[0] ?? null;
      });
      if (ordAuth && ordAuth.restaurant_id === body.restaurantId) {
        verifiedOrderId = ordAuth.order_id;
      }
    }

    if (!authCtx && !verifiedOrderId) {
      throw new DomainError('Verified order token or login required to submit feedback', 401, 'VERIFICATION_REQUIRED');
    }

    const id = await withTenantContext(body.restaurantId, async (db) => {
      if (body.mode === 'complaint') {
        const { rows: [c] } = await db.query<{ id: string }>(
          `INSERT INTO complaints (restaurant_id, order_id, customer_user_id, category, subject, description)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [
            body.restaurantId,
            verifiedOrderId,
            authCtx?.userId ?? null,
            body.category,
            body.subject || `Order Issue (${body.category})`,
            body.comment,
          ]
        );
        return c.id;
      }

      const { rows: [fb] } = await db.query<{ id: string }>(
        `INSERT INTO customer_feedback (restaurant_id, order_id, customer_user_id, food_rating, service_rating, delay_rating, issue_category, comment)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          body.restaurantId,
          verifiedOrderId,
          authCtx?.userId ?? null,
          body.foodRating ?? 5,
          body.serviceRating ?? null,
          body.delayRating ?? null,
          body.category === 'missing_item' ? 'wrong_item' : body.category === 'staff_service' ? 'service' : body.category,
          body.comment,
        ]
      );
      return fb.id;
    });

    return NextResponse.json({ ok: true, id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
