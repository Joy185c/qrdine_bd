import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { assertTableLimit } from '@/lib/entitlements';
import { generateOpaqueToken } from '@/lib/utils';
import { writeAuditLog } from '@/lib/audit';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['tables.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: zones } = await db.query(
        `SELECT * FROM table_zones WHERE restaurant_id = $1 ORDER BY sort_order ASC, name ASC`,
        [ctx.restaurantId]
      );
      const { rows: tables } = await db.query(
        `SELECT t.*, p.pos_x, p.pos_y, p.width, p.height,
                q.id AS qr_id, q.opaque_code, q.token_version, q.last_scanned_at,
                ts.id AS open_session_id, ts.opened_at AS session_opened_at
         FROM restaurant_tables t
         LEFT JOIN table_layout_positions p ON p.table_id = t.id
         LEFT JOIN qr_tokens q ON q.table_id = t.id AND q.is_active = TRUE AND q.qr_type = 'table'
         LEFT JOIN table_sessions ts ON ts.table_id = t.id AND ts.status = 'open'
         WHERE t.restaurant_id = $1
         ORDER BY t.sort_order ASC, t.table_number ASC`,
        [ctx.restaurantId]
      );
      const { rows: counterQrs } = await db.query(
        `SELECT * FROM qr_tokens WHERE restaurant_id = $1 AND table_id IS NULL AND is_active = TRUE ORDER BY created_at ASC`,
        [ctx.restaurantId]
      );
      const { rows: serviceRequests } = await db.query(
        `SELECT sr.*, t.table_number, t.display_name AS table_name
         FROM service_requests sr
         LEFT JOIN restaurant_tables t ON t.id = sr.table_id
         WHERE sr.restaurant_id = $1 AND sr.status != 'resolved'
         ORDER BY sr.created_at DESC`,
        [ctx.restaurantId]
      );
      return { zones, tables, counterQrs, serviceRequests };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const CreateTableSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_zone'),
    name: z.string().min(2).max(60),
  }),
  z.object({
    action: z.literal('create_table'),
    tableNumber: z.string().min(1).max(20),
    displayName: z.string().min(1).max(60),
    zoneId: z.string().uuid().nullable().optional(),
    seatsCount: z.number().int().min(1).max(30).default(4),
    shape: z.enum(['round', 'square', 'rectangle']).default('square'),
  }),
  z.object({
    action: z.literal('create_counter_qr'),
    label: z.string().min(2).max(60),
    qrType: z.enum(['counter', 'menu_only']).default('counter'),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['tables.manage']);
    const body = CreateTableSchema.parse(await req.json());

    const result = await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'create_zone') {
        const { rows: [z] } = await db.query(
          `INSERT INTO table_zones (restaurant_id, name) VALUES ($1, $2) RETURNING *`,
          [ctx.restaurantId, body.name.trim()]
        );
        return z;
      }

      if (body.action === 'create_counter_qr') {
        const opaqueCode = `qr-${generateOpaqueToken(12)}`;
        const { rows: [qr] } = await db.query(
          `INSERT INTO qr_tokens (restaurant_id, table_id, qr_type, opaque_code, label)
           VALUES ($1, NULL, $2, $3, $4) RETURNING *`,
          [ctx.restaurantId, body.qrType, opaqueCode, body.label.trim()]
        );
        return qr;
      }

      await assertTableLimit(db, ctx.restaurantId);
      const { rows: [tbl] } = await db.query<{ id: string }>(
        `INSERT INTO restaurant_tables (restaurant_id, zone_id, table_number, display_name, seats_count, shape)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [ctx.restaurantId, body.zoneId ?? null, body.tableNumber.trim(), body.displayName.trim(), body.seatsCount, body.shape]
      );
      await db.query(
        `INSERT INTO table_layout_positions (table_id, restaurant_id, pos_x, pos_y, width, height)
         VALUES ($1, $2, 60, 60, 108, 96)`,
        [tbl.id, ctx.restaurantId]
      );
      const opaqueCode = `qr-${generateOpaqueToken(12)}`;
      await db.query(
        `INSERT INTO qr_tokens (restaurant_id, table_id, qr_type, opaque_code, label)
         VALUES ($1, $2, 'table', $3, $4)`,
        [ctx.restaurantId, tbl.id, opaqueCode, `${body.displayName.trim()} QR`]
      );
      return tbl;
    });

    return NextResponse.json({ ok: true, created: result }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchTableSchema = z.object({
  action: z.enum(['update_status', 'update_layout', 'regenerate_qr', 'close_session', 'resolve_service_request']),
  tableId: z.string().uuid().optional(),
  serviceRequestId: z.string().uuid().optional(),
  status: z.enum(['available', 'occupied', 'ordering', 'needs_service', 'closed']).optional(),
  posX: z.number().int().min(0).max(2000).optional(),
  posY: z.number().int().min(0).max(2000).optional(),
  reason: z.string().max(200).optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['tables.manage']);
    const body = PatchTableSchema.parse(await req.json());

    await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.action === 'resolve_service_request' && body.serviceRequestId) {
        const { rows: [sr] } = await db.query<{ table_id: string | null }>(
          `UPDATE service_requests SET status = 'resolved', acknowledged_by = $1, resolved_at = NOW()
           WHERE restaurant_id = $2 AND id = $3 RETURNING table_id`,
          [ctx.userId, ctx.restaurantId, body.serviceRequestId]
        );
        if (sr?.table_id) {
          await db.query(
            `UPDATE restaurant_tables SET status = 'occupied', updated_at = NOW()
             WHERE restaurant_id = $1 AND id = $2 AND status = 'needs_service'`,
            [ctx.restaurantId, sr.table_id]
          );
        }
        return;
      }

      if (!body.tableId) throw new DomainError('tableId is required', 400, 'MISSING_TABLE');

      if (body.action === 'update_status' && body.status) {
        await db.query(
          `UPDATE restaurant_tables SET status = $1, updated_at = NOW() WHERE restaurant_id = $2 AND id = $3`,
          [body.status, ctx.restaurantId, body.tableId]
        );
      } else if (body.action === 'update_layout') {
        await db.query(
          `UPDATE table_layout_positions SET pos_x = COALESCE($1, pos_x), pos_y = COALESCE($2, pos_y)
           WHERE restaurant_id = $3 AND table_id = $4`,
          [body.posX ?? null, body.posY ?? null, ctx.restaurantId, body.tableId]
        );
      } else if (body.action === 'close_session') {
        await db.query(
          `UPDATE table_sessions SET status = 'closed', closed_by_user_id = $1, closed_at = NOW()
           WHERE restaurant_id = $2 AND table_id = $3 AND status = 'open'`,
          [ctx.userId, ctx.restaurantId, body.tableId]
        );
        await db.query(
          `UPDATE restaurant_tables SET status = 'available', updated_at = NOW() WHERE restaurant_id = $1 AND id = $2`,
          [ctx.restaurantId, body.tableId]
        );
      } else if (body.action === 'regenerate_qr') {
        const { rows: oldQrs } = await db.query<{ token_version: number; label: string }>(
          `UPDATE qr_tokens SET is_active = FALSE, revoked_at = NOW(), revoked_reason = $1
           WHERE restaurant_id = $2 AND table_id = $3 AND is_active = TRUE
           RETURNING token_version, label`,
          [body.reason || 'Regenerated by staff', ctx.restaurantId, body.tableId]
        );
        const nextVer = (oldQrs[0]?.token_version ?? 0) + 1;
        const label = oldQrs[0]?.label ?? 'Table QR';
        const opaqueCode = `qr-${generateOpaqueToken(12)}`;
        await db.query(
          `INSERT INTO qr_tokens (restaurant_id, table_id, qr_type, opaque_code, token_version, label)
           VALUES ($1, $2, 'table', $3, $4, $5)`,
          [ctx.restaurantId, body.tableId, opaqueCode, nextVer, label]
        );
        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'qr.regenerated',
          entityType: 'restaurant_table',
          entityId: body.tableId,
          reason: body.reason || 'QR regenerated',
        });
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
