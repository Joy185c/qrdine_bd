-- ============================================================================
-- Migration 0002: Menu, Food Image Library, Tables, Floor Plan & QR Tokens
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Curated Food Image Assets (Platform Library + Tenant Uploads)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS food_image_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE, -- NULL = curated platform library
  title TEXT NOT NULL,
  normalized_keywords TEXT[] NOT NULL DEFAULT '{}',
  category_hint TEXT,
  image_url TEXT NOT NULL,
  thumbnail_url TEXT,
  source_name TEXT NOT NULL DEFAULT 'QR Dine Curated',
  license_type TEXT NOT NULL DEFAULT 'commercial_free',
  alt_text TEXT NOT NULL,
  is_approved BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_food_images_rest ON food_image_assets(restaurant_id);

-- ----------------------------------------------------------------------------
-- Menu Categories, Items, Variants, Addons, Combos, Versions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS menu_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_menu_categories_rest ON menu_categories(restaurant_id, sort_order) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS allergen_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES menu_categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  price_poisha BIGINT NOT NULL CHECK (price_poisha >= 0),
  cost_poisha BIGINT CHECK (cost_poisha IS NULL OR cost_poisha >= 0), -- Restricted visibility
  image_url TEXT,
  image_asset_id UUID REFERENCES food_image_assets(id) ON DELETE SET NULL,
  image_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  availability_status TEXT NOT NULL DEFAULT 'in_stock'
    CHECK (availability_status IN ('in_stock', 'low_stock', 'sold_out', 'temporarily_unavailable')),
  preparation_minutes INTEGER NOT NULL DEFAULT 15 CHECK (preparation_minutes >= 1),
  station_code TEXT NOT NULL DEFAULT 'kitchen', -- 'kitchen', 'grill', 'drinks', 'dessert'
  tags TEXT[] NOT NULL DEFAULT '{}',
  allergens TEXT[] NOT NULL DEFAULT '{}',
  dietary_labels TEXT[] NOT NULL DEFAULT '{}', -- 'halal', 'vegan', 'vegetarian', 'gluten_free'
  spicy_level INTEGER NOT NULL DEFAULT 0 CHECK (spicy_level BETWEEN 0 AND 3),
  tax_exempt BOOLEAN NOT NULL DEFAULT FALSE,
  sku TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_menu_items_rest_cat ON menu_items(restaurant_id, category_id, sort_order) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS item_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  menu_item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  name TEXT NOT NULL, -- e.g. Regular, Large
  price_delta_poisha BIGINT NOT NULL DEFAULT 0,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_item_variants_item ON item_variants(restaurant_id, menu_item_id);

CREATE TABLE IF NOT EXISTS item_addons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  menu_item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  name TEXT NOT NULL, -- e.g. Extra Cheese, Garlic Dip
  price_poisha BIGINT NOT NULL DEFAULT 0 CHECK (price_poisha >= 0),
  max_quantity INTEGER NOT NULL DEFAULT 3,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_item_addons_item ON item_addons(restaurant_id, menu_item_id);

CREATE TABLE IF NOT EXISTS combos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  combo_price_poisha BIGINT NOT NULL CHECK (combo_price_poisha >= 0),
  item_ids UUID[] NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS menu_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  snapshot JSONB NOT NULL,
  published_by UUID REFERENCES users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, version_number)
);

CREATE TABLE IF NOT EXISTS menu_item_availability (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  menu_item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  previous_status TEXT NOT NULL,
  new_status TEXT NOT NULL,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- Tables, Zones, Floor Plan, Sessions & Opaque Signed QR Tokens
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS table_zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL, -- e.g. Main Hall, Rooftop, Patio
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_table_zones_rest ON table_zones(restaurant_id);

CREATE TABLE IF NOT EXISTS restaurant_tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  zone_id UUID REFERENCES table_zones(id) ON DELETE SET NULL,
  table_number TEXT NOT NULL,
  display_name TEXT NOT NULL,
  seats_count INTEGER NOT NULL DEFAULT 4 CHECK (seats_count >= 1),
  shape TEXT NOT NULL DEFAULT 'square' CHECK (shape IN ('round', 'square', 'rectangle')),
  status TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'occupied', 'ordering', 'needs_service', 'closed')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, table_number)
);
CREATE INDEX IF NOT EXISTS idx_tables_rest ON restaurant_tables(restaurant_id, status, is_active);

CREATE TABLE IF NOT EXISTS table_layout_positions (
  table_id UUID PRIMARY KEY REFERENCES restaurant_tables(id) ON DELETE CASCADE,
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  pos_x INTEGER NOT NULL DEFAULT 40,
  pos_y INTEGER NOT NULL DEFAULT 40,
  width INTEGER NOT NULL DEFAULT 96,
  height INTEGER NOT NULL DEFAULT 96,
  rotation_deg INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS qr_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  table_id UUID REFERENCES restaurant_tables(id) ON DELETE CASCADE, -- NULL for counter/menu QR
  qr_type TEXT NOT NULL CHECK (qr_type IN ('table', 'counter', 'menu_only', 'branch')),
  opaque_code TEXT NOT NULL UNIQUE, -- random high-entropy opaque token
  token_version INTEGER NOT NULL DEFAULT 1,
  label TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  last_scanned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_qr_tokens_rest ON qr_tokens(restaurant_id, is_active);
CREATE INDEX IF NOT EXISTS idx_qr_tokens_code ON qr_tokens(opaque_code) WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS table_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES restaurant_tables(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'timed_out')),
  opened_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_table_sessions_open ON table_sessions(restaurant_id, table_id) WHERE status = 'open';
