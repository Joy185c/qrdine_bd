import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { getAuthContext, GUEST_COOKIE_NAME } from '@/lib/auth/session';
import { withPublicContext, withTenantContext } from '@/lib/db';
import { hmacSha256 } from '@/lib/utils';
import { env } from '@/lib/env';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { placeOrderInTenant } from '@/lib/orders/engine';
import { initiateSslcommerzSession } from '@/lib/payments/adapter';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { getPublicMaintenanceState, isPlatformModuleEnabled } from '@/lib/platform-config';

const PublicOrderBodySchema = z.object({
  restaurantId: z.string().uuid(),
  tableId: z.string().uuid().nullable().optional(),
  orderSource: z.enum(['table_qr', 'counter_qr', 'takeaway']).default('table_qr'),
  paymentMethod: z.enum(['cash', 'online', 'pay_after_meal']),
  customerName: z.string().max(120).optional(),
  customerPhone: z.string().max(30).optional(),
  notes: z.string().max(500).optional(),
  couponCode: z.string().max(40).optional(),
  idempotencyKey: z.string().min(8).max(128),
  items: z
    .array(
      z.object({
        menuItemId: z.string().uuid(),
        variantId: z.string().uuid().nullable().optional(),
        addonIds: z.array(z.string().uuid()).optional().default([]),
        quantity: z.number().int().min(1).max(50),
        specialInstructions: z.string().max(240).optional(),
      })
    )
    .min(1),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    checkRateLimit(`order:ip:${ip}`, 20, 60_000, 'Too many order requests. Please slow down.');

    const maint = await getPublicMaintenanceState();
    if (maint.maintenance_mode || maint.read_only_mode) {
      throw new DomainError(
        maint.maintenance_message || 'Platform is currently under maintenance. Ordering is temporarily paused.',
        503,
        'MAINTENANCE_MODE'
      );
    }
    if (!(await isPlatformModuleEnabled('customer_qr_ordering'))) {
      throw new DomainError(
        'Customer QR ordering is temporarily disabled by platform administration.',
        503,
        'PLATFORM_MODULE_DISABLED'
      );
    }

    const body = PublicOrderBodySchema.parse(await req.json());
    if (body.paymentMethod === 'online' && !(await isPlatformModuleEnabled('payment_integrations'))) {
      throw new DomainError(
        'Online payments are temporarily disabled by platform administration.',
        503,
        'PAYMENT_INTEGRATION_DISABLED'
      );
    }
    const authCtx = await getAuthContext();

    // Resolve guest session safely from HttpOnly cookie if present
    const cookieStore = await cookies();
    const rawGuestToken = cookieStore.get(GUEST_COOKIE_NAME)?.value;
    let guestSessionId: string | null = null;
    let verifiedTableId = body.tableId ?? null;

    if (rawGuestToken) {
      const tokenHash = hmacSha256(env.qrSigningSecret, rawGuestToken);
      const gs = await withPublicContext(async (db) => {
        const { rows } = await db.query<{
          session_id: string;
          restaurant_id: string;
          table_id: string | null;
          expires_at: string;
        }>(`SELECT * FROM resolve_guest_session_token($1)`, [tokenHash]);
        return rows[0] ?? null;
      });
      if (gs && gs.restaurant_id === body.restaurantId && new Date(gs.expires_at) > new Date()) {
        guestSessionId = gs.session_id;
        if (gs.table_id) {
          verifiedTableId = gs.table_id; // Never allow stale/cross-table binding
        }
      }
    }

    const placed = await placeOrderInTenant(
      {
        restaurantId: body.restaurantId,
        tableId: verifiedTableId,
        guestSessionId,
        customerUserId: authCtx?.userId ?? null,
        orderSource: verifiedTableId ? 'table_qr' : body.orderSource === 'takeaway' ? 'takeaway' : 'counter_qr',
        paymentMethod: body.paymentMethod,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        notes: body.notes,
        couponCode: body.couponCode,
        idempotencyKey: body.idempotencyKey,
        items: body.items,
      },
      { allowManualDiscount: false, actorRole: authCtx ? 'customer' : 'guest' }
    );

    let gateway: { gatewayUrl: string; tranId: string; sandboxSimulated: boolean } | null = null;
    if (body.paymentMethod === 'online') {
      gateway = await withTenantContext(body.restaurantId, (db) =>
        initiateSslcommerzSession(db, {
          restaurantId: body.restaurantId,
          orderId: placed.orderId,
          tokenNumber: placed.tokenNumber,
          amountPoisha: placed.totalPoisha,
          customerName: body.customerName || authCtx?.fullName || 'QR Dine Guest',
          customerPhone: body.customerPhone || '01700000000',
          orderAccessToken: placed.orderAccessToken,
        })
      );
    }

    return NextResponse.json(
      {
        ok: true,
        order: placed,
        gateway,
      },
      { status: placed.deduplicated ? 200 : 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
