import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { assertBranchLimit, fetchTenantEntitlements } from '@/lib/entitlements';
import { writeAuditLog } from '@/lib/audit';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['settings.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const entitlements = await fetchTenantEntitlements(db, ctx.restaurantId);
      const { rows: branches } = await db.query(
        `SELECT * FROM restaurant_branches WHERE restaurant_id = $1 ORDER BY is_main DESC, created_at ASC`,
        [ctx.restaurantId]
      );
      return { branches, maxBranches: entitlements.maxBranches };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const CreateBranchSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(120),
  address: z.string().max(240).optional(),
  city: z.string().max(80).optional(),
  phone: z.string().max(30).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['settings.manage']);
    const body = CreateBranchSchema.parse(await req.json());
    const cleanCode = body.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanCode.length < 2) throw new DomainError('Invalid branch code', 400, 'INVALID_BRANCH_CODE');

    const branch = await withTenantContext(ctx.restaurantId, async (db) => {
      await assertBranchLimit(db, ctx.restaurantId);
      const { rows: existing } = await db.query<{ id: string }>(
        `SELECT id FROM restaurant_branches WHERE restaurant_id = $1 AND code = $2 LIMIT 1`,
        [ctx.restaurantId, cleanCode]
      );
      if (existing.length > 0) {
        throw new DomainError(`Branch code ${cleanCode} already exists`, 409, 'BRANCH_CODE_EXISTS');
      }

      const { rows: [created] } = await db.query<{ id: string }>(
        `INSERT INTO restaurant_branches (restaurant_id, code, name, address, city, phone, is_main, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, FALSE, TRUE) RETURNING *`,
        [
          ctx.restaurantId,
          cleanCode,
          body.name.trim(),
          body.address?.trim() || null,
          body.city?.trim() || null,
          body.phone?.trim() || null,
        ]
      );

      await writeAuditLog(db, {
        restaurantId: ctx.restaurantId,
        actorUserId: ctx.userId,
        actorRole: ctx.roleCode,
        action: 'branch.created',
        entityType: 'restaurant_branch',
        entityId: created.id,
        afterData: { code: cleanCode, name: body.name.trim() },
      });

      return created;
    });

    return NextResponse.json({ ok: true, branch }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchBranchSchema = z.object({
  branchId: z.string().uuid(),
  isActive: z.boolean().optional(),
  name: z.string().min(2).max(120).optional(),
  address: z.string().max(240).nullable().optional(),
  city: z.string().max(80).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['settings.manage']);
    const body = PatchBranchSchema.parse(await req.json());

    await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows } = await db.query<{ id: string; is_main: boolean; is_active: boolean }>(
        `SELECT id, is_main, is_active FROM restaurant_branches WHERE restaurant_id = $1 AND id = $2 LIMIT 1`,
        [ctx.restaurantId, body.branchId]
      );
      if (rows.length === 0) throw new DomainError('Branch not found', 404, 'BRANCH_NOT_FOUND');

      if (rows[0].is_main && body.isActive === false) {
        throw new DomainError('Cannot deactivate the main branch', 400, 'CANNOT_DISABLE_MAIN_BRANCH');
      }
      if (!rows[0].is_active && body.isActive === true) {
        await assertBranchLimit(db, ctx.restaurantId);
      }

      await db.query(
        `UPDATE restaurant_branches SET
           is_active = COALESCE($1, is_active),
           name = COALESCE($2, name),
           address = COALESCE($3, address),
           city = COALESCE($4, city),
           phone = COALESCE($5, phone),
           updated_at = NOW()
         WHERE restaurant_id = $6 AND id = $7`,
        [
          body.isActive ?? null,
          body.name?.trim() ?? null,
          body.address ?? null,
          body.city ?? null,
          body.phone ?? null,
          ctx.restaurantId,
          body.branchId,
        ]
      );

      await writeAuditLog(db, {
        restaurantId: ctx.restaurantId,
        actorUserId: ctx.userId,
        actorRole: ctx.roleCode,
        action: 'branch.updated',
        entityType: 'restaurant_branch',
        entityId: body.branchId,
        afterData: body,
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
