import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';
import { placeOrderInTenant } from '@/lib/orders/engine';
import { verifyCashPaymentByStaff } from '@/lib/payments/adapter';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['orders.read']);
    const statusFilter = req.nextUrl.searchParams.get('status') ?? '';
    const sourceFilter = req.nextUrl.searchParams.get('source') ?? '';
    const search = req.nextUrl.searchParams.get('q')?.trim() ?? '';

    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: orders } = await db.query(
        `SELECT o.*, t.table_number, t.display_name AS table_name
         FROM orders o
         LEFT JOIN restaurant_tables t ON t.id = o.table_id
         WHERE o.restaurant_id = $1
           AND ($2 = '' OR o.status = $2)
           AND ($3 = '' OR o.order_source = $3)
           AND ($4 = '' OR o.token_number ILIKE '%' || $4 || '%' OR COALESCE(o.customer_name,'') ILIKE '%' || $4 || '%' OR COALESCE(t.table_number,'') ILIKE '%' || $4 || '%')
         ORDER BY o.created_at DESC
         LIMIT 80`,
        [ctx.restaurantId, statusFilter, sourceFilter, search]
      );

      const orderIds = orders.map((o) => o.id as string);
      let items: Array<Record<string, unknown>> = [];
      if (orderIds.length > 0) {
        const res = await db.query(
          `SELECT oi.*, COALESCE(
             (SELECT json_agg(json_build_object('name', m.modifier_name_snapshot, 'price', m.unit_price_poisha))
              FROM order_item_modifiers m WHERE m.order_item_id = oi.id), '[]'::json
           ) AS modifiers
           FROM order_items oi
           WHERE oi.restaurant_id = $1 AND oi.order_id = ANY($2::uuid[])
           ORDER BY oi.created_at ASC`,
          [ctx.restaurantId, orderIds]
        );
        items = res.rows;
      }

      return {
        orders: orders.map((o) => ({
          ...o,
          items: items.filter((i) => i.order_id === o.id),
        })),
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const ManualPosOrderSchema = z.object({
  tableId: z.string().uuid().nullable().optional(),
  orderSource: z.enum(['staff_pos', 'takeaway']).default('staff_pos'),
  paymentMethod: z.enum(['cash', 'online', 'pay_after_meal']).default('cash'),
  markCashPaidNow: z.boolean().default(false),
  customerName: z.string().max(120).optional(),
  customerPhone: z.string().max(30).optional(),
  notes: z.string().max(500).optional(),
  couponCode: z.string().max(40).optional(),
  manualDiscountPoisha: z.number().int().min(0).default(0),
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
    const ctx = await requireTenantAuth(['orders.create_manual']);
    const body = ManualPosOrderSchema.parse(await req.json());

    const allowManualDiscount =
      body.manualDiscountPoisha > 0 && ctx.permissions.has('payments.discount_override');

    const placed = await placeOrderInTenant(
      {
        restaurantId: ctx.restaurantId,
        tableId: body.tableId ?? null,
        createdByUserId: ctx.userId,
        orderSource: body.orderSource,
        paymentMethod: body.paymentMethod,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        notes: body.notes,
        couponCode: body.couponCode,
        manualDiscountPoisha: allowManualDiscount ? body.manualDiscountPoisha : 0,
        idempotencyKey: body.idempotencyKey,
        items: body.items,
      },
      { allowManualDiscount, actorRole: ctx.roleCode }
    );

    if (body.markCashPaidNow && body.paymentMethod === 'cash' && ctx.permissions.has('payments.cash_verify')) {
      await verifyCashPaymentByStaff({
        restaurantId: ctx.restaurantId,
        orderId: placed.orderId,
        staffUserId: ctx.userId,
        staffRole: ctx.roleCode,
        receivedAmountPoisha: placed.totalPoisha,
        notes: 'POS immediate cash payment',
      });
      placed.paymentStatus = 'paid';
    }

    return NextResponse.json({ ok: true, order: placed }, { status: placed.deduplicated ? 200 : 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
