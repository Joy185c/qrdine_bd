import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const status = (req.nextUrl.searchParams.get('status') ?? '').trim();
    const search = (req.nextUrl.searchParams.get('search') ?? '').trim().toLowerCase();
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 50) || 50));
    const offset = (page - 1) * limit;

    const data = await withPlatformContext(async (db) => {
      const { rows: [cnt] } = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM invoices inv
         JOIN restaurants r ON r.id = inv.restaurant_id
         WHERE ($1 = '' OR inv.status = $1)
           AND ($2 = '' OR LOWER(inv.invoice_number) LIKE '%' || $2 || '%' OR LOWER(r.name) LIKE '%' || $2 || '%' OR LOWER(r.slug) LIKE '%' || $2 || '%')`,
        [status, search]
      );

      const { rows: invoices } = await db.query(
        `SELECT inv.*, r.name AS restaurant_name, r.slug AS restaurant_slug, r.email AS restaurant_email,
                r.address AS restaurant_address, r.city AS restaurant_city,
                sp.code AS plan_code, sp.name AS plan_name, s.billing_cycle
         FROM invoices inv
         JOIN restaurants r ON r.id = inv.restaurant_id
         LEFT JOIN subscriptions s ON s.id = inv.subscription_id
         LEFT JOIN plan_versions pv ON pv.id = s.plan_version_id
         LEFT JOIN subscription_plans sp ON sp.id = pv.plan_id
         WHERE ($1 = '' OR inv.status = $1)
           AND ($2 = '' OR LOWER(inv.invoice_number) LIKE '%' || $2 || '%' OR LOWER(r.name) LIKE '%' || $2 || '%' OR LOWER(r.slug) LIKE '%' || $2 || '%')
         ORDER BY inv.created_at DESC
         LIMIT $3 OFFSET $4`,
        [status, search, limit, offset]
      );

      const total = Number(cnt?.total ?? 0);
      return {
        invoices,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const CreateInvoiceSchema = z.object({
  restaurantId: z.string().uuid(),
  amountPoisha: z.number().int().min(1),
  discountPoisha: z.number().int().min(0).default(0),
  dueDays: z.number().int().min(0).max(90).default(7),
  notes: z.string().max(300).optional(),
  lineItems: z
    .array(z.object({ label: z.string().min(2).max(120), amountPoisha: z.number().int().min(0) }))
    .optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = CreateInvoiceSchema.parse(await req.json());
    if (body.discountPoisha > body.amountPoisha) {
      throw new DomainError('Discount cannot exceed invoice subtotal', 400, 'INVALID_DISCOUNT');
    }

    const created = await withPlatformContext(async (db) => {
      const { rows: subRows } = await db.query<{ id: string }>(
        `SELECT id FROM subscriptions WHERE restaurant_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [body.restaurantId]
      );
      if (subRows.length === 0) throw new DomainError('Restaurant has no subscription record', 404, 'NO_SUBSCRIPTION');

      const totalPoisha = body.amountPoisha - body.discountPoisha;
      const invNum = `INV-MAN-${Date.now().toString().slice(-8)}`;
      const lineItems =
        body.lineItems && body.lineItems.length > 0
          ? body.lineItems
          : [{ label: body.notes || 'Platform Subscription / Service Fee', amountPoisha: body.amountPoisha }];

      const { rows: [inv] } = await db.query<{ id: string; invoice_number: string }>(
        `INSERT INTO invoices (
           restaurant_id, subscription_id, invoice_number, amount_poisha, discount_poisha,
           total_poisha, status, due_date, billing_period_start, billing_period_end, line_items, notes
         ) VALUES ($1, $2, $3, $4, $5, $6, 'open', NOW() + make_interval(days => $7::int), NOW(), NOW() + INTERVAL '30 days', $8::jsonb, $9)
         RETURNING *`,
        [
          body.restaurantId,
          subRows[0].id,
          invNum,
          body.amountPoisha,
          body.discountPoisha,
          totalPoisha,
          body.dueDays,
          JSON.stringify(lineItems),
          body.notes?.trim() ?? null,
        ]
      );

      await writeAuditLog(db, {
        restaurantId: body.restaurantId,
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'super_admin.invoice_created',
        entityType: 'invoice',
        entityId: inv.id,
        afterData: { invoiceNumber: invNum, totalPoisha },
      });

      return inv;
    });

    return NextResponse.json({ ok: true, invoice: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchInvoiceSchema = z.object({
  invoiceId: z.string().uuid(),
  action: z.enum(['mark_paid', 'void', 'mark_failed']),
  gatewayReference: z.string().max(120).optional(),
  reason: z.string().max(300).optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = PatchInvoiceSchema.parse(await req.json());

    await withPlatformContext(async (db) => {
      const { rows } = await db.query<{ id: string; restaurant_id: string; status: string; notes: string | null }>(
        `SELECT id, restaurant_id, status, notes FROM invoices WHERE id = $1 FOR UPDATE`,
        [body.invoiceId]
      );
      if (rows.length === 0) throw new DomainError('Invoice not found', 404, 'INVOICE_NOT_FOUND');
      const inv = rows[0];

      if (inv.status === 'void') throw new DomainError('Voided invoices cannot be modified', 409, 'INVOICE_VOID');
      if (body.action === 'mark_paid' && inv.status === 'paid') {
        throw new DomainError('Invoice is already marked paid', 409, 'INVOICE_ALREADY_PAID');
      }

      if (body.action === 'mark_paid') {
        await db.query(
          `UPDATE invoices SET status = 'paid', paid_at = NOW(), gateway_reference = COALESCE($1, gateway_reference) WHERE id = $2`,
          [body.gatewayReference?.trim() || 'MANUAL_ADMIN', inv.id]
        );
        // Activate Email Plan entitlement if this invoice is for an email upgrade
        const match = inv.notes?.match(/^Email Plan:\s*([a-z0-9_]+)\s*\((monthly|yearly)\)/i);
        if (match) {
          const [, planCode, cycle] = match;
          const { rows: [plan] } = await db.query<{ id: string; service_tier: string }>(
            `SELECT id, service_tier FROM email_subscription_plans WHERE code = $1 LIMIT 1`,
            [planCode.toLowerCase()]
          );
          if (plan) {
            const days = cycle.toLowerCase() === 'yearly' ? 365 : 30;
            await db.query(
              `INSERT INTO tenant_email_subscriptions (restaurant_id, plan_id, billing_cycle, status, current_period_end, invoice_id)
               VALUES ($1, $2, $3, 'active', NOW() + make_interval(days => $4::int), $5)`,
              [inv.restaurant_id, plan.id, cycle.toLowerCase(), days, inv.id]
            );
            await db.query(
              `INSERT INTO tenant_email_settings (restaurant_id, service_mode, plan_id, updated_at)
               VALUES ($1, $2, $3, NOW())
               ON CONFLICT (restaurant_id) DO UPDATE SET service_mode = $2, plan_id = $3, updated_at = NOW()`,
              [inv.restaurant_id, plan.service_tier, plan.id]
            );
          }
        }
      } else if (body.action === 'void') {
        await db.query(
          `UPDATE invoices SET status = 'void', notes = COALESCE($1, notes) WHERE id = $2`,
          [body.reason ?? 'Voided by Super Admin', inv.id]
        );
      } else {
        await db.query(
          `UPDATE invoices SET status = 'failed', notes = COALESCE($1, notes) WHERE id = $2`,
          [body.reason ?? 'Payment failed', inv.id]
        );
      }

      await writeAuditLog(db, {
        restaurantId: inv.restaurant_id,
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: `super_admin.invoice_${body.action}`,
        entityType: 'invoice',
        entityId: inv.id,
        reason: body.reason,
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
