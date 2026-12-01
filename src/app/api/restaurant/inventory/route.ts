import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['inventory.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: items } = await db.query(
        `SELECT i.*, mi.name AS linked_menu_item_name, mi.availability_status AS menu_availability
         FROM inventory_items i
         LEFT JOIN menu_items mi ON mi.id = i.linked_menu_item_id
         WHERE i.restaurant_id = $1
         ORDER BY i.current_stock ASC, i.name ASC`,
        [ctx.restaurantId]
      );
      const { rows: movements } = await db.query(
        `SELECT sm.*, i.name AS item_name, u.email AS actor_email
         FROM stock_movements sm
         JOIN inventory_items i ON i.id = sm.inventory_item_id
         LEFT JOIN users u ON u.id = sm.actor_user_id
         WHERE sm.restaurant_id = $1
         ORDER BY sm.created_at DESC LIMIT 40`,
        [ctx.restaurantId]
      );
      const { rows: expenses } = await db.query(
        `SELECT * FROM expenses WHERE restaurant_id = $1 ORDER BY expense_date DESC, created_at DESC LIMIT 40`,
        [ctx.restaurantId]
      );
      return { items, movements, expenses };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const InventoryPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_item'),
    name: z.string().min(2).max(120),
    unit: z.string().default('pcs'),
    currentStock: z.number().min(0),
    minThreshold: z.number().min(0).default(5),
    unitCostPoisha: z.number().int().min(0).default(0),
    supplierName: z.string().max(120).optional(),
    linkedMenuItemId: z.string().uuid().nullable().optional(),
  }),
  z.object({
    action: z.literal('adjust_stock'),
    inventoryItemId: z.string().uuid(),
    movementType: z.enum(['received', 'damaged', 'wasted', 'correction']),
    quantityDelta: z.number(),
    reason: z.string().min(3).max(240),
  }),
  z.object({
    action: z.literal('add_expense'),
    category: z.enum(['rent', 'payroll', 'utility', 'supplies', 'delivery', 'other']),
    title: z.string().min(2).max(120),
    amountPoisha: z.number().int().min(1),
    expenseDate: z.string(),
    notes: z.string().max(240).optional(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['inventory.manage']);
    const body = InventoryPostSchema.parse(await req.json());

    await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'create_item') {
        const { rows: [inv] } = await db.query<{ id: string }>(
          `INSERT INTO inventory_items (restaurant_id, linked_menu_item_id, name, unit, current_stock, min_threshold, unit_cost_poisha, supplier_name)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [ctx.restaurantId, body.linkedMenuItemId ?? null, body.name.trim(), body.unit, body.currentStock, body.minThreshold, body.unitCostPoisha, body.supplierName ?? null]
        );
        await db.query(
          `INSERT INTO stock_movements (restaurant_id, inventory_item_id, movement_type, quantity_delta, reason, actor_user_id)
           VALUES ($1, $2, 'received', $3, 'Initial stock', $4)`,
          [ctx.restaurantId, inv.id, body.currentStock, ctx.userId]
        );
      } else if (body.action === 'adjust_stock') {
        const { rows: [cur] } = await db.query<{ current_stock: string; linked_menu_item_id: string | null }>(
          `SELECT current_stock, linked_menu_item_id FROM inventory_items WHERE restaurant_id = $1 AND id = $2 FOR UPDATE`,
          [ctx.restaurantId, body.inventoryItemId]
        );
        if (!cur) throw new DomainError('Inventory item not found', 404, 'NOT_FOUND');
        const nextStock = Number(cur.current_stock) + body.quantityDelta;
        if (nextStock < 0) throw new DomainError('Stock cannot become negative', 400, 'NEGATIVE_STOCK');

        await db.query(
          `UPDATE inventory_items SET current_stock = $1, updated_at = NOW() WHERE restaurant_id = $2 AND id = $3`,
          [nextStock, ctx.restaurantId, body.inventoryItemId]
        );
        await db.query(
          `INSERT INTO stock_movements (restaurant_id, inventory_item_id, movement_type, quantity_delta, reason, actor_user_id)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [ctx.restaurantId, body.inventoryItemId, body.movementType, body.quantityDelta, body.reason.trim(), ctx.userId]
        );
        if (cur.linked_menu_item_id && nextStock > 0) {
          await db.query(
            `UPDATE menu_items SET availability_status = 'in_stock' WHERE restaurant_id = $1 AND id = $2 AND availability_status = 'sold_out'`,
            [ctx.restaurantId, cur.linked_menu_item_id]
          );
        }
      } else if (body.action === 'add_expense') {
        await db.query(
          `INSERT INTO expenses (restaurant_id, category, title, amount_poisha, expense_date, notes, recorded_by)
           VALUES ($1, $2, $3, $4, $5::date, $6, $7)`,
          [ctx.restaurantId, body.category, body.title.trim(), body.amountPoisha, body.expenseDate, body.notes ?? null, ctx.userId]
        );
      }
    });

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
