import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError, DomainError } from '@/lib/api-helpers';
import { assertMenuItemLimit } from '@/lib/entitlements';
import { slugify } from '@/lib/utils';
import { sanitizeImageUrl } from '@/lib/security';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['menu.read']);
    const suggestQuery = req.nextUrl.searchParams.get('suggestImage');

    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      if (suggestQuery !== null) {
        const kw = suggestQuery.trim().toLowerCase();
        const { rows: images } = await db.query(
          `SELECT id, title, category_hint, image_url, source_name, license_type, alt_text
           FROM food_image_assets
           WHERE (restaurant_id IS NULL OR restaurant_id = $1) AND is_approved = TRUE
             AND ($2 = '' OR LOWER(title) LIKE '%' || $2 || '%' OR EXISTS (
               SELECT 1 FROM unnest(normalized_keywords) k WHERE LOWER(k) LIKE '%' || $2 || '%'
             ))
           ORDER BY created_at DESC LIMIT 12`,
          [ctx.restaurantId, kw]
        );
        return { suggestions: images };
      }

      const { rows: categories } = await db.query(
        `SELECT * FROM menu_categories WHERE restaurant_id = $1 AND deleted_at IS NULL ORDER BY sort_order ASC, name ASC`,
        [ctx.restaurantId]
      );
      const canSeeCost = ctx.permissions.has('reports.cost_view') || ctx.roleCode === 'owner' || ctx.roleCode === 'manager';
      const { rows: items } = await db.query(
        `SELECT id, category_id, name, slug, description, price_poisha,
                ${canSeeCost ? 'cost_poisha' : 'NULL::bigint AS cost_poisha'},
                image_url, image_asset_id, availability_status, preparation_minutes,
                station_code, dietary_labels, spicy_level, is_published, sort_order
         FROM menu_items
         WHERE restaurant_id = $1 AND deleted_at IS NULL
         ORDER BY sort_order ASC, name ASC`,
        [ctx.restaurantId]
      );
      const { rows: variants } = await db.query(
        `SELECT * FROM item_variants WHERE restaurant_id = $1 ORDER BY sort_order ASC`,
        [ctx.restaurantId]
      );
      const { rows: addons } = await db.query(
        `SELECT * FROM item_addons WHERE restaurant_id = $1 ORDER BY sort_order ASC`,
        [ctx.restaurantId]
      );
      return { categories, items, variants, addons };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const CreateMenuSchema = z.discriminatedUnion('entity', [
  z.object({
    entity: z.literal('category'),
    name: z.string().min(2).max(80),
    description: z.string().max(240).optional(),
    sortOrder: z.number().int().default(0),
  }),
  z.object({
    entity: z.literal('item'),
    categoryId: z.string().uuid(),
    name: z.string().min(2).max(120),
    description: z.string().max(500).optional(),
    pricePoisha: z.number().int().min(0),
    costPoisha: z.number().int().min(0).nullable().optional(),
    preparationMinutes: z.number().int().min(1).max(180).default(15),
    stationCode: z.string().default('kitchen'),
    spicyLevel: z.number().int().min(0).max(3).default(0),
    dietaryLabels: z.array(z.string()).default([]),
    imageUrl: z.string().nullable().optional(),
    imageAssetId: z.string().uuid().nullable().optional(),
    approveImage: z.boolean().default(false),
    variants: z.array(z.object({ name: z.string().min(1), priceDeltaPoisha: z.number().int() })).optional(),
    addons: z.array(z.object({ name: z.string().min(1), pricePoisha: z.number().int().min(0) })).optional(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['menu.write']);
    const body = CreateMenuSchema.parse(await req.json());

    const created = await withTenantContext(ctx.restaurantId, async (db) => {
      if (body.entity === 'category') {
        const slug = `${slugify(body.name) || 'cat'}-${Math.floor(100 + Math.random() * 900)}`;
        const { rows: [cat] } = await db.query(
          `INSERT INTO menu_categories (restaurant_id, name, slug, description, sort_order)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [ctx.restaurantId, body.name.trim(), slug, body.description ?? null, body.sortOrder]
        );
        return cat;
      }

      await assertMenuItemLimit(db, ctx.restaurantId);
      const slug = `${slugify(body.name) || 'item'}-${Math.floor(100 + Math.random() * 900)}`;

      let resolvedImageUrl: string | null = null;
      let resolvedAssetId: string | null = null;
      // Non-negotiable rule: never auto-publish image suggestion without owner/staff approval
      if (body.approveImage) {
        resolvedImageUrl = body.imageUrl ? sanitizeImageUrl(body.imageUrl) : null;
        resolvedAssetId = body.imageAssetId ?? null;
      }

      const { rows: [item] } = await db.query<{ id: string }>(
        `INSERT INTO menu_items (
           restaurant_id, category_id, name, slug, description, price_poisha, cost_poisha,
           image_url, image_asset_id, image_approved_by, preparation_minutes, station_code,
           dietary_labels, spicy_level
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
        [
          ctx.restaurantId,
          body.categoryId,
          body.name.trim(),
          slug,
          body.description ?? null,
          body.pricePoisha,
          body.costPoisha ?? null,
          resolvedImageUrl,
          resolvedAssetId,
          body.approveImage ? ctx.userId : null,
          body.preparationMinutes,
          body.stationCode,
          body.dietaryLabels,
          body.spicyLevel,
        ]
      );

      for (const [idx, v] of (body.variants ?? []).entries()) {
        await db.query(
          `INSERT INTO item_variants (restaurant_id, menu_item_id, name, price_delta_poisha, is_default, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [ctx.restaurantId, item.id, v.name, v.priceDeltaPoisha, idx === 0, idx]
        );
      }

      for (const [idx, a] of (body.addons ?? []).entries()) {
        await db.query(
          `INSERT INTO item_addons (restaurant_id, menu_item_id, name, price_poisha, sort_order)
           VALUES ($1, $2, $3, $4, $5)`,
          [ctx.restaurantId, item.id, a.name, a.pricePoisha, idx]
        );
      }

      return item;
    });

    return NextResponse.json({ ok: true, created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

const PatchMenuSchema = z.object({
  id: z.string().uuid(),
  availabilityStatus: z.enum(['in_stock', 'low_stock', 'sold_out', 'temporarily_unavailable']).optional(),
  pricePoisha: z.number().int().min(0).optional(),
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(500).optional(),
  preparationMinutes: z.number().int().min(1).max(180).optional(),
  isPublished: z.boolean().optional(),
  imageUrl: z.string().nullable().optional(),
  imageAssetId: z.string().uuid().nullable().optional(),
  approveImage: z.boolean().optional(),
  deleteItem: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['menu.write']);
    const body = PatchMenuSchema.parse(await req.json());

    await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: curRows } = await db.query<{ availability_status: string }>(
        `SELECT availability_status FROM menu_items WHERE restaurant_id = $1 AND id = $2 LIMIT 1`,
        [ctx.restaurantId, body.id]
      );
      if (curRows.length === 0) throw new DomainError('Menu item not found', 404, 'NOT_FOUND');

      if (body.deleteItem) {
        await db.query(`UPDATE menu_items SET deleted_at = NOW() WHERE restaurant_id = $1 AND id = $2`, [
          ctx.restaurantId,
          body.id,
        ]);
        return;
      }

      if (body.availabilityStatus && body.availabilityStatus !== curRows[0].availability_status) {
        await db.query(
          `INSERT INTO menu_item_availability (restaurant_id, menu_item_id, previous_status, new_status, changed_by)
           VALUES ($1, $2, $3, $4, $5)`,
          [ctx.restaurantId, body.id, curRows[0].availability_status, body.availabilityStatus, ctx.userId]
        );
      }

      await db.query(
        `UPDATE menu_items SET
           availability_status = COALESCE($1, availability_status),
           price_poisha = COALESCE($2, price_poisha),
           name = COALESCE($3, name),
           description = COALESCE($4, description),
           preparation_minutes = COALESCE($5, preparation_minutes),
           is_published = COALESCE($6, is_published),
           image_url = CASE WHEN $7::boolean THEN $8 ELSE image_url END,
           image_asset_id = CASE WHEN $7::boolean THEN $9 ELSE image_asset_id END,
           image_approved_by = CASE WHEN $7::boolean THEN $10 ELSE image_approved_by END,
           updated_at = NOW()
         WHERE restaurant_id = $11 AND id = $12`,
        [
          body.availabilityStatus ?? null,
          body.pricePoisha ?? null,
          body.name ?? null,
          body.description ?? null,
          body.preparationMinutes ?? null,
          body.isPublished ?? null,
          Boolean(body.approveImage),
          body.imageUrl ? sanitizeImageUrl(body.imageUrl) : null,
          body.imageAssetId ?? null,
          ctx.userId,
          ctx.restaurantId,
          body.id,
        ]
      );
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
