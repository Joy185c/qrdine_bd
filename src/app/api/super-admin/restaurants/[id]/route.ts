import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { assertBranchLimit, fetchTenantEntitlements } from '@/lib/entitlements';
import { writeAuditLog } from '@/lib/audit';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin();
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      throw new DomainError('Invalid restaurant ID', 400, 'INVALID_ID');
    }

    const data = await withPlatformContext(async (db) => {
      const { rows: restRows } = await db.query(
        `SELECT * FROM restaurants WHERE id = $1 LIMIT 1`,
        [id]
      );
      if (restRows.length === 0) throw new DomainError('Restaurant not found', 404, 'NOT_FOUND');
      const restaurant = restRows[0] as Record<string, unknown> & { owner_user_id: string | null };

      const { rows: settingsRows } = await db.query(
        `SELECT * FROM restaurant_settings WHERE restaurant_id = $1 LIMIT 1`,
        [id]
      );

      let owner: Record<string, unknown> | null = null;
      if (restaurant.owner_user_id) {
        const { rows: ownerRows } = await db.query(
          `SELECT u.id, u.email, u.phone, u.is_active, u.totp_enabled, u.email_verified_at,
                  u.failed_login_attempts, u.locked_until, u.last_login_at, u.created_at,
                  up.full_name
           FROM users u
           LEFT JOIN user_profiles up ON up.user_id = u.id
           WHERE u.id = $1 LIMIT 1`,
          [restaurant.owner_user_id]
        );
        owner = ownerRows[0] ?? null;
      }

      const { rows: staff } = await db.query(
        `SELECT m.id AS membership_id, m.user_id, m.role_code, m.status, m.created_at,
                u.email, u.phone, u.last_login_at, up.full_name
         FROM restaurant_memberships m
         JOIN users u ON u.id = m.user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE m.restaurant_id = $1
         ORDER BY CASE m.role_code WHEN 'owner' THEN 0 ELSE 1 END, m.created_at ASC`,
        [id]
      );

      const { rows: branches } = await db.query(
        `SELECT * FROM restaurant_branches WHERE restaurant_id = $1 ORDER BY is_main DESC, created_at ASC`,
        [id]
      );

      const entitlements = await fetchTenantEntitlements(db, id);
      const { rows: subRows } = await db.query(
        `SELECT s.*, sp.code AS plan_code, sp.name AS plan_name
         FROM subscriptions s
         JOIN plan_versions pv ON pv.id = s.plan_version_id
         JOIN subscription_plans sp ON sp.id = pv.plan_id
         WHERE s.restaurant_id = $1
         ORDER BY s.created_at DESC LIMIT 1`,
        [id]
      );

      const { rows: [usage] } = await db.query<{
        tables_used: string;
        staff_used: string;
        branches_used: string;
        items_used: string;
        orders_month: string;
        total_orders: string;
        completed_orders: string;
        cancelled_orders: string;
        gross_revenue_poisha: string;
        paid_revenue_poisha: string;
        open_complaints: string;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM restaurant_tables WHERE restaurant_id = $1)::text AS tables_used,
           (SELECT COUNT(*) FROM restaurant_memberships WHERE restaurant_id = $1 AND status != 'disabled')::text AS staff_used,
           (SELECT COUNT(*) FROM restaurant_branches WHERE restaurant_id = $1 AND is_active = TRUE)::text AS branches_used,
           (SELECT COUNT(*) FROM menu_items WHERE restaurant_id = $1 AND deleted_at IS NULL)::text AS items_used,
           (SELECT COUNT(*) FROM orders WHERE restaurant_id = $1 AND created_at >= DATE_TRUNC('month', NOW()) AND status NOT IN ('cancelled','rejected'))::text AS orders_month,
           (SELECT COUNT(*) FROM orders WHERE restaurant_id = $1)::text AS total_orders,
           (SELECT COUNT(*) FROM orders WHERE restaurant_id = $1 AND status IN ('collected','completed'))::text AS completed_orders,
           (SELECT COUNT(*) FROM orders WHERE restaurant_id = $1 AND status IN ('cancelled','rejected'))::text AS cancelled_orders,
           (SELECT COALESCE(SUM(total_poisha), 0) FROM orders WHERE restaurant_id = $1 AND status NOT IN ('cancelled','rejected'))::text AS gross_revenue_poisha,
           (SELECT COALESCE(SUM(amount_poisha), 0) FROM payments WHERE restaurant_id = $1 AND status = 'paid')::text AS paid_revenue_poisha,
           (SELECT COUNT(*) FROM complaints WHERE restaurant_id = $1 AND status IN ('new','reviewing','escalated'))::text AS open_complaints`,
        [id]
      );

      const { rows: invoices } = await db.query(
        `SELECT * FROM invoices WHERE restaurant_id = $1 ORDER BY created_at DESC LIMIT 15`,
        [id]
      );

      const { rows: auditLogs } = await db.query(
        `SELECT a.id, a.actor_role, a.action, a.entity_type, a.reason, a.created_at, u.email AS actor_email
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         WHERE a.restaurant_id = $1
         ORDER BY a.created_at DESC LIMIT 20`,
        [id]
      );

      return {
        restaurant,
        settings: settingsRows[0] ?? null,
        owner,
        staff,
        branches,
        subscription: subRows[0] ?? null,
        entitlements,
        usage: {
          tablesUsed: Number(usage.tables_used),
          staffUsed: Number(usage.staff_used),
          branchesUsed: Number(usage.branches_used),
          itemsUsed: Number(usage.items_used),
          ordersThisMonth: Number(usage.orders_month),
        },
        overviewStats: {
          totalOrders: Number(usage.total_orders),
          completedOrders: Number(usage.completed_orders),
          cancelledOrders: Number(usage.cancelled_orders),
          grossRevenuePoisha: Number(usage.gross_revenue_poisha),
          paidRevenuePoisha: Number(usage.paid_revenue_poisha),
          openComplaints: Number(usage.open_complaints),
        },
        invoices,
        auditLogs,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchTenantDetailSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_profile_settings'),
    name: z.string().min(2).max(120).optional(),
    legalName: z.string().max(160).nullable().optional(),
    email: z.string().email().nullable().optional(),
    phone: z.string().max(30).nullable().optional(),
    address: z.string().max(240).nullable().optional(),
    city: z.string().max(80).nullable().optional(),
    timezone: z.string().max(60).optional(),
    operationalStatus: z.enum(['open', 'busy', 'paused', 'closed']).optional(),
    suspendedMenuVisible: z.boolean().optional(),
    taxRateBps: z.number().int().min(0).max(5000).optional(),
    serviceChargeBps: z.number().int().min(0).max(3000).optional(),
    allowCashPayment: z.boolean().optional(),
    allowOnlinePayment: z.boolean().optional(),
    allowPayAfterMeal: z.boolean().optional(),
    reason: z.string().min(3).max(300).default('Updated via Super Admin console'),
  }),
  z.object({
    action: z.literal('create_branch'),
    code: z.string().min(2).max(20),
    name: z.string().min(2).max(120),
    address: z.string().max(240).optional(),
    city: z.string().max(80).optional(),
    phone: z.string().max(30).optional(),
  }),
  z.object({
    action: z.literal('toggle_branch'),
    branchId: z.string().uuid(),
    isActive: z.boolean(),
  }),
  z.object({
    action: z.literal('unlock_owner'),
    reason: z.string().min(3).max(300).default('Unlocked by Super Admin'),
  }),
]);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin();
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      throw new DomainError('Invalid restaurant ID', 400, 'INVALID_ID');
    }
    const body = PatchTenantDetailSchema.parse(await req.json());

    await withPlatformContext(async (db) => {
      const { rows: restRows } = await db.query<{ id: string; owner_user_id: string | null }>(
        `SELECT id, owner_user_id FROM restaurants WHERE id = $1 LIMIT 1`,
        [id]
      );
      if (restRows.length === 0) throw new DomainError('Restaurant not found', 404, 'NOT_FOUND');

      if (body.action === 'update_profile_settings') {
        await db.query(
          `UPDATE restaurants SET
             name = COALESCE($1, name),
             legal_name = COALESCE($2, legal_name),
             email = COALESCE($3, email),
             phone = COALESCE($4, phone),
             address = COALESCE($5, address),
             city = COALESCE($6, city),
             timezone = COALESCE($7, timezone),
             operational_status = COALESCE($8, operational_status),
             suspended_menu_visible = COALESCE($9, suspended_menu_visible),
             updated_at = NOW()
           WHERE id = $10`,
          [
            body.name?.trim() ?? null,
            body.legalName ?? null,
            body.email ?? null,
            body.phone ?? null,
            body.address ?? null,
            body.city ?? null,
            body.timezone ?? null,
            body.operationalStatus ?? null,
            body.suspendedMenuVisible ?? null,
            id,
          ]
        );

        await db.query(
          `UPDATE restaurant_settings SET
             tax_rate_bps = COALESCE($1, tax_rate_bps),
             service_charge_bps = COALESCE($2, service_charge_bps),
             allow_cash_payment = COALESCE($3, allow_cash_payment),
             allow_online_payment = COALESCE($4, allow_online_payment),
             allow_pay_after_meal = COALESCE($5, allow_pay_after_meal),
             updated_at = NOW()
           WHERE restaurant_id = $6`,
          [
            body.taxRateBps ?? null,
            body.serviceChargeBps ?? null,
            body.allowCashPayment ?? null,
            body.allowOnlinePayment ?? null,
            body.allowPayAfterMeal ?? null,
            id,
          ]
        );

        await writeAuditLog(db, {
          restaurantId: id,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.tenant_settings_updated',
          entityType: 'restaurant',
          entityId: id,
          reason: body.reason,
          afterData: body,
        });
      } else if (body.action === 'create_branch') {
        await assertBranchLimit(db, id);
        const cleanCode = body.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
        if (cleanCode.length < 2) throw new DomainError('Invalid branch code', 400, 'INVALID_BRANCH_CODE');

        const { rows: [branch] } = await db.query<{ id: string }>(
          `INSERT INTO restaurant_branches (restaurant_id, code, name, address, city, phone, is_main, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, FALSE, TRUE) RETURNING id`,
          [id, cleanCode, body.name.trim(), body.address ?? null, body.city ?? null, body.phone ?? null]
        );

        await writeAuditLog(db, {
          restaurantId: id,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.branch_created',
          entityType: 'restaurant_branch',
          entityId: branch.id,
          reason: 'Created via Super Admin tenant detail',
          afterData: { code: cleanCode, name: body.name.trim() },
        });
      } else if (body.action === 'toggle_branch') {
        const { rows } = await db.query<{ id: string; is_main: boolean; is_active: boolean }>(
          `SELECT id, is_main, is_active FROM restaurant_branches WHERE restaurant_id = $1 AND id = $2 LIMIT 1`,
          [id, body.branchId]
        );
        if (rows.length === 0) throw new DomainError('Branch not found', 404, 'BRANCH_NOT_FOUND');
        if (rows[0].is_main && !body.isActive) {
          throw new DomainError('Cannot deactivate main branch', 400, 'CANNOT_DISABLE_MAIN_BRANCH');
        }
        if (!rows[0].is_active && body.isActive) {
          await assertBranchLimit(db, id);
        }
        await db.query(
          `UPDATE restaurant_branches SET is_active = $1, updated_at = NOW() WHERE restaurant_id = $2 AND id = $3`,
          [body.isActive, id, body.branchId]
        );
        await writeAuditLog(db, {
          restaurantId: id,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.branch_toggled',
          entityType: 'restaurant_branch',
          entityId: body.branchId,
          afterData: { isActive: body.isActive },
        });
      } else if (body.action === 'unlock_owner') {
        const ownerId = restRows[0].owner_user_id;
        if (!ownerId) throw new DomainError('Restaurant has no assigned owner', 404, 'NO_OWNER');
        await db.query(
          `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, is_active = TRUE, updated_at = NOW() WHERE id = $1`,
          [ownerId]
        );
        await writeAuditLog(db, {
          restaurantId: id,
          actorUserId: ctx.userId,
          actorRole: 'super_admin',
          action: 'super_admin.owner_unlocked',
          entityType: 'user',
          entityId: ownerId,
          reason: body.reason,
        });
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
