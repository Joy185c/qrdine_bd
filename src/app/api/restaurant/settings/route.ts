import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { writeAuditLog } from '@/lib/audit';
import { realtimeBus } from '@/lib/realtime/bus';
import { fetchTenantEntitlements } from '@/lib/entitlements';
import { sanitizeImageUrl } from '@/lib/security';
import crypto from 'crypto';

export async function GET() {
  try {
    const ctx = await requireTenantAuth(['settings.manage']);
    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: [rest] } = await db.query(`SELECT * FROM restaurants WHERE id = $1`, [ctx.restaurantId]);
      const { rows: [settings] } = await db.query(`SELECT * FROM restaurant_settings WHERE restaurant_id = $1`, [ctx.restaurantId]);
      const entitlements = await fetchTenantEntitlements(db, ctx.restaurantId);
      return { restaurant: rest, settings, entitlements };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchSettingsSchema = z.object({
  mode: z.enum(['operational_status', 'profile', 'theme', 'theme_rollback', 'checkout_rules']),
  operationalStatus: z.enum(['open', 'busy', 'paused', 'closed']).optional(),
  pauseReason: z.string().max(240).nullable().optional(),
  busyExtraPrepMinutes: z.number().int().min(0).max(120).optional(),
  busyMaxActiveOrders: z.number().int().min(1).max(500).nullable().optional(),
  manualApprovalMode: z.boolean().optional(),
  name: z.string().min(2).max(120).optional(),
  phone: z.string().max(30).optional(),
  address: z.string().max(240).optional(),
  city: z.string().max(80).optional(),
  timezone: z.string().max(60).optional(),
  bannerUrl: z.string().max(500).nullable().optional(),
  logoUrl: z.string().max(500).nullable().optional(),
  themePreset: z.enum(['minimal_editorial', 'vibrant_fastfood', 'cafe_modern']).optional(),
  accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  backgroundColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  textColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  menuLayout: z.enum(['grid', 'list', 'compact']).optional(),
  publishTheme: z.boolean().optional(),
  taxRateBps: z.number().int().min(0).max(5000).optional(),
  taxInclusive: z.boolean().optional(),
  serviceChargeBps: z.number().int().min(0).max(3000).optional(),
  allowCashPayment: z.boolean().optional(),
  allowOnlinePayment: z.boolean().optional(),
  allowPayAfterMeal: z.boolean().optional(),
  cashAutoAccept: z.boolean().optional(),
  defaultPrepMinutes: z.number().int().min(1).max(180).optional(),
  defaultServingMode: z.enum(['self_pickup', 'dine_in_serve']).optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['settings.manage']);
    const body = PatchSettingsSchema.parse(await req.json());

    await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.mode === 'operational_status' && body.operationalStatus) {
        const { rows: [prev] } = await db.query<{ operational_status: string }>(
          `SELECT operational_status FROM restaurants WHERE id = $1`,
          [ctx.restaurantId]
        );
        await db.query(
          `UPDATE restaurants SET
             operational_status = $1,
             pause_reason = $2,
             busy_extra_prep_minutes = COALESCE($3, busy_extra_prep_minutes),
             busy_max_active_orders = $4,
             manual_approval_mode = COALESCE($5, manual_approval_mode),
             updated_at = NOW()
           WHERE id = $6`,
          [
            body.operationalStatus,
            body.pauseReason ?? null,
            body.busyExtraPrepMinutes ?? null,
            body.busyMaxActiveOrders ?? null,
            body.manualApprovalMode ?? null,
            ctx.restaurantId,
          ]
        );
        await writeAuditLog(db, {
          restaurantId: ctx.restaurantId,
          actorUserId: ctx.userId,
          actorRole: ctx.roleCode,
          action: 'restaurant.operational_status_changed',
          entityType: 'restaurant',
          entityId: ctx.restaurantId,
          reason: body.pauseReason ?? `Switched to ${body.operationalStatus}`,
          beforeData: { operationalStatus: prev.operational_status },
          afterData: { operationalStatus: body.operationalStatus, busyMaxActiveOrders: body.busyMaxActiveOrders },
        });
        realtimeBus.publish({
          eventId: crypto.randomUUID(),
          restaurantId: ctx.restaurantId,
          type: 'RestaurantStatusChanged',
          version: 1,
          timestamp: new Date().toISOString(),
          data: { operationalStatus: body.operationalStatus },
        });
      } else if (body.mode === 'profile') {
        const hasBanner = body.bannerUrl !== undefined;
        const hasLogo = body.logoUrl !== undefined;
        const safeBanner = hasBanner ? sanitizeImageUrl(body.bannerUrl) : null;
        const safeLogo = hasLogo ? sanitizeImageUrl(body.logoUrl) : null;

        await db.query(
          `UPDATE restaurants SET
             name = COALESCE($1, name),
             phone = COALESCE($2, phone),
             address = COALESCE($3, address),
             city = COALESCE($4, city),
             timezone = COALESCE($5, timezone),
             banner_url = CASE WHEN $6::boolean THEN $7 ELSE banner_url END,
             logo_url = CASE WHEN $8::boolean THEN $9 ELSE logo_url END,
             updated_at = NOW()
           WHERE id = $10`,
          [
            body.name ?? null,
            body.phone ?? null,
            body.address ?? null,
            body.city ?? null,
            body.timezone ?? null,
            hasBanner,
            safeBanner,
            hasLogo,
            safeLogo,
            ctx.restaurantId,
          ]
        );
      } else if (body.mode === 'theme') {
        const { rows: [cur] } = await db.query<{
          theme_preset: string;
          accent_color: string;
          background_color: string;
          text_color: string;
          menu_layout: string;
          theme_published_version: number;
          theme_history: unknown[];
        }>(`SELECT theme_preset, accent_color, background_color, text_color, menu_layout, theme_published_version, theme_history FROM restaurant_settings WHERE restaurant_id = $1`, [ctx.restaurantId]);

        const snapshot = {
          version: cur.theme_published_version,
          theme_preset: cur.theme_preset,
          accent_color: cur.accent_color,
          background_color: cur.background_color,
          text_color: cur.text_color,
          menu_layout: cur.menu_layout,
        };
        const nextHistory = [snapshot, ...(Array.isArray(cur.theme_history) ? cur.theme_history : [])].slice(0, 5);

        await db.query(
          `UPDATE restaurant_settings SET
             theme_preset = COALESCE($1, theme_preset),
             accent_color = COALESCE($2, accent_color),
             background_color = COALESCE($3, background_color),
             text_color = COALESCE($4, text_color),
             menu_layout = COALESCE($5, menu_layout),
             theme_published_version = theme_published_version + 1,
             theme_history = $6::jsonb,
             updated_at = NOW()
           WHERE restaurant_id = $7`,
          [
            body.themePreset ?? null,
            body.accentColor ?? null,
            body.backgroundColor ?? null,
            body.textColor ?? null,
            body.menuLayout ?? null,
            JSON.stringify(nextHistory),
            ctx.restaurantId,
          ]
        );
      } else if (body.mode === 'theme_rollback') {
        const { rows: [cur] } = await db.query<{ theme_history: Array<Record<string, string>> }>(
          `SELECT theme_history FROM restaurant_settings WHERE restaurant_id = $1`,
          [ctx.restaurantId]
        );
        const prev = cur?.theme_history?.[0];
        if (!prev) throw new DomainError('No previous theme version to restore', 400, 'NO_THEME_HISTORY');
        await db.query(
          `UPDATE restaurant_settings SET
             theme_preset = $1, accent_color = $2, background_color = $3, text_color = $4, menu_layout = $5,
             theme_history = $6::jsonb, updated_at = NOW()
           WHERE restaurant_id = $7`,
          [
            prev.theme_preset,
            prev.accent_color,
            prev.background_color,
            prev.text_color,
            prev.menu_layout,
            JSON.stringify(cur.theme_history.slice(1)),
            ctx.restaurantId,
          ]
        );
      } else if (body.mode === 'checkout_rules') {
        await db.query(
          `UPDATE restaurant_settings SET
             tax_rate_bps = COALESCE($1, tax_rate_bps),
             tax_inclusive = COALESCE($2, tax_inclusive),
             service_charge_bps = COALESCE($3, service_charge_bps),
             allow_cash_payment = COALESCE($4, allow_cash_payment),
             allow_online_payment = COALESCE($5, allow_online_payment),
             allow_pay_after_meal = COALESCE($6, allow_pay_after_meal),
             cash_auto_accept = COALESCE($7, cash_auto_accept),
             default_prep_minutes = COALESCE($8, default_prep_minutes),
             default_serving_mode = COALESCE($9, default_serving_mode),
             updated_at = NOW()
           WHERE restaurant_id = $10`,
          [
            body.taxRateBps ?? null,
            body.taxInclusive ?? null,
            body.serviceChargeBps ?? null,
            body.allowCashPayment ?? null,
            body.allowOnlinePayment ?? null,
            body.allowPayAfterMeal ?? null,
            body.cashAutoAccept ?? null,
            body.defaultPrepMinutes ?? null,
            body.defaultServingMode ?? null,
            ctx.restaurantId,
          ]
        );
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
