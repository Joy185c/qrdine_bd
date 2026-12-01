-- ============================================================================
-- QR DINE — FULL DATABASE SETUP (generated 2026-12-01T16:34:39.898Z)
-- Run this ONCE in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- Contains migrations: 0001_core_tenancy_auth.sql, 0002_menu_tables_qr.sql, 0003_orders_kitchen_payments.sql, 0004_customers_loyalty_ops.sql, 0005_rls_policies.sql, 0006_phase2_hardening.sql, 0007_phase3_launch.sql, 0008_supabase_hardening.sql, 0009_tenant_branches.sql, 0010_phase5_finance.sql, 0011_phase6_support_and_comms.sql, 0012_phase7_platform_config.sql, 0013_phase8_security_center.sql
-- Safe to re-run (all statements are idempotent).
-- ============================================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- >>>>>>>>>> 0001_core_tenancy_auth.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0001: Core Tenancy, Auth, RBAC, Subscriptions & Audit Logs
-- ============================================================================

-- gen_random_uuid() is built into PostgreSQL 13+ core (no pgcrypto needed)

-- ----------------------------------------------------------------------------
-- Users & Profiles (Platform + Tenant Staff + Registered Customers)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  totp_secret TEXT,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  recovery_codes_hash JSONB NOT NULL DEFAULT '[]'::jsonb,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  whatsapp_number TEXT,
  preferred_language TEXT NOT NULL DEFAULT 'en',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_jti TEXT NOT NULL UNIQUE,
  active_restaurant_id UUID,
  ip_address TEXT,
  user_agent TEXT,
  two_fa_verified BOOLEAN NOT NULL DEFAULT FALSE,
  step_up_verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user_active ON user_sessions(user_id, revoked_at, expires_at);

-- ----------------------------------------------------------------------------
-- Subscription Plans, Versions & Entitlements (Platform-owned)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  monthly_price_poisha BIGINT NOT NULL DEFAULT 0,
  yearly_price_poisha BIGINT NOT NULL DEFAULT 0,
  trial_days INTEGER NOT NULL DEFAULT 14,
  support_tier TEXT NOT NULL DEFAULT 'standard',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plan_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES subscription_plans(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL DEFAULT 1,
  monthly_price_poisha BIGINT NOT NULL DEFAULT 0,
  yearly_price_poisha BIGINT NOT NULL DEFAULT 0,
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plan_id, version_number)
);

CREATE TABLE IF NOT EXISTS plan_entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_version_id UUID NOT NULL REFERENCES plan_versions(id) ON DELETE CASCADE,
  max_tables INTEGER NOT NULL DEFAULT 15,
  max_branches INTEGER NOT NULL DEFAULT 1,
  max_staff INTEGER NOT NULL DEFAULT 10,
  max_menu_items INTEGER NOT NULL DEFAULT 100,
  monthly_order_limit INTEGER NOT NULL DEFAULT 3000,
  storage_mb INTEGER NOT NULL DEFAULT 512,
  features JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- Restaurants (Tenants) & Settings
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS restaurants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  legal_name TEXT,
  owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  email TEXT,
  phone TEXT,
  address TEXT,
  city TEXT,
  country TEXT NOT NULL DEFAULT 'BD',
  currency TEXT NOT NULL DEFAULT 'BDT',
  timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
  onboarding_status TEXT NOT NULL DEFAULT 'pending_verification'
    CHECK (onboarding_status IN ('pending_verification', 'approved', 'rejected', 'suspended')),
  operational_status TEXT NOT NULL DEFAULT 'open'
    CHECK (operational_status IN ('open', 'busy', 'paused', 'closed')),
  pause_reason TEXT,
  pause_resume_at TIMESTAMPTZ,
  busy_extra_prep_minutes INTEGER NOT NULL DEFAULT 0,
  busy_max_active_orders INTEGER,
  manual_approval_mode BOOLEAN NOT NULL DEFAULT FALSE,
  suspended_menu_visible BOOLEAN NOT NULL DEFAULT TRUE,
  logo_url TEXT,
  banner_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_restaurants_onboarding ON restaurants(onboarding_status);

CREATE TABLE IF NOT EXISTS tenant_domains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  domain TEXT NOT NULL UNIQUE,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS restaurant_settings (
  restaurant_id UUID PRIMARY KEY REFERENCES restaurants(id) ON DELETE CASCADE,
  theme_preset TEXT NOT NULL DEFAULT 'minimal_editorial'
    CHECK (theme_preset IN ('minimal_editorial', 'vibrant_fastfood', 'cafe_modern')),
  accent_color TEXT NOT NULL DEFAULT '#D95D24',
  background_color TEXT NOT NULL DEFAULT '#FAF8F5',
  text_color TEXT NOT NULL DEFAULT '#18181B',
  typography_preset TEXT NOT NULL DEFAULT 'sans_clean',
  menu_layout TEXT NOT NULL DEFAULT 'grid',
  item_card_style TEXT NOT NULL DEFAULT 'elevated',
  theme_draft JSONB,
  theme_published_version INTEGER NOT NULL DEFAULT 1,
  theme_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_serving_mode TEXT NOT NULL DEFAULT 'self_pickup'
    CHECK (default_serving_mode IN ('self_pickup', 'dine_in_serve')),
  tax_rate_bps INTEGER NOT NULL DEFAULT 0, -- basis points (500 = 5.00%)
  tax_inclusive BOOLEAN NOT NULL DEFAULT FALSE,
  service_charge_bps INTEGER NOT NULL DEFAULT 0,
  allow_cash_payment BOOLEAN NOT NULL DEFAULT TRUE,
  allow_online_payment BOOLEAN NOT NULL DEFAULT TRUE,
  allow_pay_after_meal BOOLEAN NOT NULL DEFAULT FALSE,
  cash_auto_accept BOOLEAN NOT NULL DEFAULT FALSE,
  default_prep_minutes INTEGER NOT NULL DEFAULT 15,
  batching_buffer_minutes INTEGER NOT NULL DEFAULT 5,
  business_day_cutoff_hour INTEGER NOT NULL DEFAULT 4, -- 4 AM business day rollover
  token_prefix TEXT NOT NULL DEFAULT '',
  token_reset_scope TEXT NOT NULL DEFAULT 'daily' CHECK (token_reset_scope IN ('daily', 'continuous')),
  ping_cooldown_seconds INTEGER NOT NULL DEFAULT 180,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- RBAC: Roles, Permissions, Memberships
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE, -- NULL = global template
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, code)
);

CREATE TABLE IF NOT EXISTS permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS restaurant_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL, -- 'owner', 'manager', 'cashier', 'waiter', 'kitchen', 'inventory', 'accountant'
  custom_role_id UUID REFERENCES roles(id) ON DELETE SET NULL,
  permission_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'disabled')),
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON restaurant_memberships(user_id, status);
CREATE INDEX IF NOT EXISTS idx_memberships_rest ON restaurant_memberships(restaurant_id, role_code, status);

-- ----------------------------------------------------------------------------
-- Subscriptions, Invoices & Platform Coupons
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  plan_version_id UUID NOT NULL REFERENCES plan_versions(id),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly')),
  status TEXT NOT NULL DEFAULT 'trial'
    CHECK (status IN ('trial', 'active', 'past_due', 'grace', 'suspended', 'cancelled', 'expired')),
  trial_ends_at TIMESTAMPTZ,
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days'),
  grace_ends_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  is_comp BOOLEAN NOT NULL DEFAULT FALSE,
  comp_reason TEXT,
  manual_override_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_rest ON subscriptions(restaurant_id, status);

CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL UNIQUE,
  amount_poisha BIGINT NOT NULL,
  discount_poisha BIGINT NOT NULL DEFAULT 0,
  total_poisha BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'BDT',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'void', 'failed')),
  due_date TIMESTAMPTZ NOT NULL,
  paid_at TIMESTAMPTZ,
  gateway_reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_invoices_rest ON invoices(restaurant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS platform_coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed_poisha', 'trial_extension_days')),
  discount_value INTEGER NOT NULL,
  applicable_plan_id UUID REFERENCES subscription_plans(id) ON DELETE SET NULL,
  max_redemptions INTEGER,
  redemption_count INTEGER NOT NULL DEFAULT 0,
  valid_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id UUID NOT NULL,
  coupon_scope TEXT NOT NULL CHECK (coupon_scope IN ('platform', 'restaurant')),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  discount_applied_poisha BIGINT NOT NULL DEFAULT 0,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_rest ON coupon_redemptions(restaurant_id, coupon_id);

-- ----------------------------------------------------------------------------
-- Audit & Staff Activity Logs (Append-Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE, -- NULL for platform-wide actions
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  reason TEXT,
  before_data JSONB,
  after_data JSONB,
  request_id TEXT,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_rest_time ON audit_logs(restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS staff_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  staff_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_staff_activity_rest ON staff_activity_logs(restaurant_id, created_at DESC);

INSERT INTO schema_migrations (filename) VALUES ('0001_core_tenancy_auth.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0002_menu_tables_qr.sql >>>>>>>>>>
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

INSERT INTO schema_migrations (filename) VALUES ('0002_menu_tables_qr.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0003_orders_kitchen_payments.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0003: Orders, Sessions, KDS, Payments, Refunds & Idempotency
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Guest Sessions & Service Requests
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS guest_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  table_id UUID REFERENCES restaurant_tables(id) ON DELETE SET NULL,
  table_session_id UUID REFERENCES table_sessions(id) ON DELETE SET NULL,
  customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  session_token_hash TEXT NOT NULL UNIQUE, -- HMAC-SHA256 of opaque guest session token
  channel TEXT NOT NULL DEFAULT 'table_qr' CHECK (channel IN ('table_qr', 'counter_qr', 'manual')),
  display_label TEXT,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '12 hours'),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_guest_sessions_rest ON guest_sessions(restaurant_id, expires_at);

CREATE TABLE IF NOT EXISTS service_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  table_id UUID REFERENCES restaurant_tables(id) ON DELETE SET NULL,
  guest_session_id UUID REFERENCES guest_sessions(id) ON DELETE SET NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('call_waiter', 'water', 'bill', 'cutlery', 'other')),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_requests_rest ON service_requests(restaurant_id, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- Orders, Order Sequences, Snapshots, Access Tokens, Status History
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_sequences (
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  business_date DATE NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 100,
  PRIMARY KEY (restaurant_id, business_date)
);

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  table_id UUID REFERENCES restaurant_tables(id) ON DELETE SET NULL,
  table_session_id UUID REFERENCES table_sessions(id) ON DELETE SET NULL,
  guest_session_id UUID REFERENCES guest_sessions(id) ON DELETE SET NULL,
  customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL, -- staff if manual
  order_source TEXT NOT NULL CHECK (order_source IN ('table_qr', 'counter_qr', 'staff_pos', 'takeaway')),
  token_number TEXT NOT NULL, -- e.g. '101', '102' (human friendly, NOT auth!)
  business_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN (
      'submitted', 'awaiting_verification', 'accepted',
      'preparing', 'delayed', 'ready', 'collected', 'completed',
      'rejected', 'cancelled'
    )),
  payment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN (
      'pending', 'initiated', 'paid', 'failed', 'cancelled',
      'refunded', 'partially_refunded', 'disputed'
    )),
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'online', 'pay_after_meal')),
  serving_mode TEXT NOT NULL DEFAULT 'self_pickup'
    CHECK (serving_mode IN ('self_pickup', 'dine_in_serve')),
  priority INTEGER NOT NULL DEFAULT 0, -- 0=normal, 1=expedite, 2=urgent (manager restricted)
  customer_name TEXT,
  customer_phone TEXT,
  notes TEXT,
  coupon_code TEXT,
  subtotal_poisha BIGINT NOT NULL DEFAULT 0,
  discount_poisha BIGINT NOT NULL DEFAULT 0,
  tax_poisha BIGINT NOT NULL DEFAULT 0,
  service_charge_poisha BIGINT NOT NULL DEFAULT 0,
  total_poisha BIGINT NOT NULL DEFAULT 0 CHECK (total_poisha >= 0),
  estimated_prep_minutes INTEGER NOT NULL DEFAULT 15,
  estimated_ready_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  preparing_at TIMESTAMPTZ,
  ready_at TIMESTAMPTZ,
  collected_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  cancellation_source TEXT CHECK (cancellation_source IN ('customer', 'staff', 'system')),
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, business_date, token_number),
  UNIQUE (restaurant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_orders_rest_status ON orders(restaurant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_rest_date ON orders(restaurant_id, business_date, token_number);
CREATE INDEX IF NOT EXISTS idx_orders_guest_session ON orders(guest_session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS order_access_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, -- high-entropy signed/hashed credential
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '72 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_access_order ON order_access_tokens(order_id);

CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id UUID REFERENCES menu_items(id) ON DELETE SET NULL,
  -- Immutable Snapshot Fields:
  item_name_snapshot TEXT NOT NULL,
  variant_name_snapshot TEXT,
  unit_price_poisha BIGINT NOT NULL,
  unit_cost_poisha BIGINT,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  modifiers_total_poisha BIGINT NOT NULL DEFAULT 0,
  line_total_poisha BIGINT NOT NULL,
  station_code TEXT NOT NULL DEFAULT 'kitchen',
  item_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (item_status IN ('pending', 'preparing', 'ready', 'cancelled')),
  special_instructions TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(restaurant_id, order_id);

CREATE TABLE IF NOT EXISTS order_item_modifiers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  addon_id UUID REFERENCES item_addons(id) ON DELETE SET NULL,
  modifier_name_snapshot TEXT NOT NULL,
  unit_price_poisha BIGINT NOT NULL DEFAULT 0,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1)
);

CREATE TABLE IF NOT EXISTS order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  changed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_by_role TEXT NOT NULL,
  reason TEXT,
  eta_before TIMESTAMPTZ,
  eta_after TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_status_history(restaurant_id, order_id, created_at);

-- ----------------------------------------------------------------------------
-- Kitchen Display System (KDS)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kitchen_stations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (restaurant_id, code)
);

CREATE TABLE IF NOT EXISTS order_station_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  station_code TEXT NOT NULL DEFAULT 'kitchen',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'preparing', 'ready', 'held')),
  hold_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_station_items_rest ON order_station_items(restaurant_id, station_code, status);

CREATE TABLE IF NOT EXISTS kitchen_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  event_version INTEGER NOT NULL DEFAULT 1,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_kitchen_events_rest_time ON kitchen_events(restaurant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS order_pings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  pinged_by_role TEXT NOT NULL, -- 'customer', 'waiter', 'manager'
  pinged_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT 'Customer checking order status',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'acknowledged', 'dismissed')),
  acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_pings_rest ON order_pings(restaurant_id, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- Payments, Transactions, Webhooks, Cash Verification, Refunds, Ledger
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount_poisha BIGINT NOT NULL CHECK (amount_poisha >= 0),
  currency TEXT NOT NULL DEFAULT 'BDT',
  method TEXT NOT NULL CHECK (method IN ('cash', 'online', 'card_pos', 'mfs')),
  provider TEXT NOT NULL DEFAULT 'counter', -- 'counter', 'sslcommerz'
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'initiated', 'paid', 'failed', 'cancelled', 'refunded', 'partially_refunded', 'disputed')),
  refunded_amount_poisha BIGINT NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  needs_reconciliation BOOLEAN NOT NULL DEFAULT FALSE,
  reconciliation_note TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(restaurant_id, order_id);
CREATE INDEX IF NOT EXISTS idx_payments_recon ON payments(restaurant_id, needs_reconciliation) WHERE needs_reconciliation = TRUE;

CREATE TABLE IF NOT EXISTS payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  gateway_name TEXT NOT NULL,
  gateway_tran_id TEXT NOT NULL UNIQUE,
  gateway_val_id TEXT,
  session_key TEXT,
  amount_poisha BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'BDT',
  status TEXT NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated', 'validated', 'failed', 'cancelled')),
  raw_response JSONB,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  processing_status TEXT NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received', 'processed', 'ignored', 'failed')),
  error_message TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, external_event_id)
);

CREATE TABLE IF NOT EXISTS cash_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  verified_by_user_id UUID NOT NULL REFERENCES users(id),
  received_amount_poisha BIGINT NOT NULL CHECK (received_amount_poisha >= 0),
  change_given_poisha BIGINT NOT NULL DEFAULT 0,
  notes TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  amount_poisha BIGINT NOT NULL CHECK (amount_poisha > 0),
  refund_type TEXT NOT NULL CHECK (refund_type IN ('full', 'partial', 'void')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'approved', 'processing', 'succeeded', 'failed', 'rejected')),
  requested_by_user_id UUID NOT NULL REFERENCES users(id),
  approved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  gateway_refund_ref TEXT,
  idempotency_key TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_refunds_rest ON refunds(restaurant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  refund_id UUID REFERENCES refunds(id) ON DELETE SET NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('sale_cash', 'sale_online', 'refund_cash', 'refund_online', 'adjustment')),
  amount_poisha BIGINT NOT NULL, -- positive for inflow, negative for outflow
  method TEXT NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT,
  business_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ledger_rest_date ON payment_ledger_entries(restaurant_id, business_date);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER,
  response_body JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  UNIQUE (restaurant_id, scope, key)
);

INSERT INTO schema_migrations (filename) VALUES ('0003_orders_kitchen_payments.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0004_customers_loyalty_ops.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0004: Customers, Loyalty, Coupons, Feedback, Inventory & Ops
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Customers, Identity Links & Loyalty
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  display_name TEXT,
  phone TEXT,
  email TEXT,
  marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  total_orders INTEGER NOT NULL DEFAULT 0,
  total_spent_poisha BIGINT NOT NULL DEFAULT 0,
  last_order_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customers_rest ON customers(restaurant_id, phone, email);

CREATE TABLE IF NOT EXISTS customer_identity_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verified_via TEXT NOT NULL,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, user_id)
);

CREATE TABLE IF NOT EXISTS customer_order_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id)
);

CREATE TABLE IF NOT EXISTS loyalty_programs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL UNIQUE REFERENCES restaurants(id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  earn_mode TEXT NOT NULL DEFAULT 'spend' CHECK (earn_mode IN ('spend', 'visits', 'orders')),
  points_per_100_bdt INTEGER NOT NULL DEFAULT 10,
  points_per_visit INTEGER NOT NULL DEFAULT 25,
  point_value_poisha INTEGER NOT NULL DEFAULT 100, -- 1 point = 1 BDT
  min_redeem_points INTEGER NOT NULL DEFAULT 50,
  max_discount_percent INTEGER NOT NULL DEFAULT 30,
  reward_expiry_days INTEGER NOT NULL DEFAULT 180,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS loyalty_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  points_balance INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
  lifetime_points INTEGER NOT NULL DEFAULT 0,
  tier TEXT NOT NULL DEFAULT 'bronze' CHECK (tier IN ('bronze', 'silver', 'gold')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, customer_id)
);

CREATE TABLE IF NOT EXISTS loyalty_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  loyalty_account_id UUID NOT NULL REFERENCES loyalty_accounts(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  tx_type TEXT NOT NULL CHECK (tx_type IN ('earn', 'redeem', 'expire', 'adjust', 'reverse')),
  points_delta INTEGER NOT NULL,
  note TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS loyalty_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  points_required INTEGER NOT NULL CHECK (points_required > 0),
  reward_type TEXT NOT NULL CHECK (reward_type IN ('discount_poisha', 'discount_percent', 'free_item')),
  reward_value INTEGER NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- Restaurant Coupons & Offers
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS restaurant_coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed_poisha')),
  discount_value INTEGER NOT NULL CHECK (discount_value > 0),
  max_discount_poisha BIGINT,
  min_order_poisha BIGINT NOT NULL DEFAULT 0,
  usage_limit INTEGER,
  per_customer_limit INTEGER NOT NULL DEFAULT 1,
  redemption_count INTEGER NOT NULL DEFAULT 0,
  combinable BOOLEAN NOT NULL DEFAULT FALSE,
  valid_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, code)
);
CREATE INDEX IF NOT EXISTS idx_rest_coupons ON restaurant_coupons(restaurant_id, is_active);

-- ----------------------------------------------------------------------------
-- Feedback & Complaints
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  guest_session_id UUID REFERENCES guest_sessions(id) ON DELETE SET NULL,
  food_rating INTEGER NOT NULL CHECK (food_rating BETWEEN 1 AND 5),
  service_rating INTEGER CHECK (service_rating BETWEEN 1 AND 5),
  delay_rating INTEGER CHECK (delay_rating BETWEEN 1 AND 5),
  issue_category TEXT CHECK (issue_category IN ('food_quality', 'delay', 'wrong_item', 'payment', 'service', 'other')),
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_feedback_rest ON customer_feedback(restaurant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS complaints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  guest_session_id UUID REFERENCES guest_sessions(id) ON DELETE SET NULL,
  category TEXT NOT NULL CHECK (category IN ('delay', 'food_quality', 'missing_item', 'payment', 'staff_service', 'other')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'replied', 'resolved', 'escalated')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  assigned_staff_id UUID REFERENCES users(id) ON DELETE SET NULL,
  resolution_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_complaints_rest ON complaints(restaurant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS complaint_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  complaint_id UUID NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  sender_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  sender_role TEXT NOT NULL,
  is_internal_note BOOLEAN NOT NULL DEFAULT FALSE,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- Expenses, Inventory, Daily Closings, Shifts, Attendance, Reservations
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('rent', 'payroll', 'utility', 'supplies', 'delivery', 'other')),
  title TEXT NOT NULL,
  amount_poisha BIGINT NOT NULL CHECK (amount_poisha > 0),
  expense_date DATE NOT NULL,
  notes TEXT,
  recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_expenses_rest_date ON expenses(restaurant_id, expense_date DESC);

CREATE TABLE IF NOT EXISTS inventory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  linked_menu_item_id UUID REFERENCES menu_items(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'pcs',
  current_stock NUMERIC(12,3) NOT NULL DEFAULT 0,
  min_threshold NUMERIC(12,3) NOT NULL DEFAULT 5,
  unit_cost_poisha BIGINT NOT NULL DEFAULT 0,
  supplier_name TEXT,
  oversell_policy TEXT NOT NULL DEFAULT 'block' CHECK (oversell_policy IN ('block', 'warn')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_inventory_rest ON inventory_items(restaurant_id);

CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  inventory_item_id UUID NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('received', 'sale_deduct', 'damaged', 'wasted', 'correction', 'cancel_restore')),
  quantity_delta NUMERIC(12,3) NOT NULL,
  reason TEXT NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stock_movements_item ON stock_movements(restaurant_id, inventory_item_id, created_at DESC);

CREATE TABLE IF NOT EXISTS daily_closings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  business_date DATE NOT NULL,
  opening_cash_poisha BIGINT NOT NULL DEFAULT 0,
  expected_cash_poisha BIGINT NOT NULL DEFAULT 0,
  counted_cash_poisha BIGINT NOT NULL DEFAULT 0,
  variance_poisha BIGINT NOT NULL DEFAULT 0,
  variance_reason TEXT,
  gross_sales_poisha BIGINT NOT NULL DEFAULT 0,
  net_sales_poisha BIGINT NOT NULL DEFAULT 0,
  online_sales_poisha BIGINT NOT NULL DEFAULT 0,
  refunds_poisha BIGINT NOT NULL DEFAULT 0,
  closed_by_user_id UUID NOT NULL REFERENCES users(id),
  approved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  is_locked BOOLEAN NOT NULL DEFAULT TRUE,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, business_date)
);

CREATE TABLE IF NOT EXISTS staff_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL,
  shift_start TIMESTAMPTZ NOT NULL,
  shift_end TIMESTAMPTZ NOT NULL,
  break_minutes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'active', 'completed', 'late', 'absent', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (shift_end > shift_start)
);

CREATE TABLE IF NOT EXISTS staff_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shift_id UUID REFERENCES staff_shifts(id) ON DELETE SET NULL,
  clock_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  clock_out_at TIMESTAMPTZ,
  adjustment_reason TEXT,
  adjusted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  table_id UUID REFERENCES restaurant_tables(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  party_size INTEGER NOT NULL CHECK (party_size >= 1),
  reserved_for TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 90,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'confirmed', 'arrived', 'seated', 'completed', 'cancelled', 'no_show')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reservations_rest_time ON reservations(restaurant_id, reserved_for);

CREATE TABLE IF NOT EXISTS waitlist_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  party_size INTEGER NOT NULL CHECK (party_size >= 1),
  estimated_wait_minutes INTEGER NOT NULL DEFAULT 20,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'notified', 'seated', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- Notifications & Background Jobs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  guest_session_id UUID REFERENCES guest_sessions(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'web_push', 'email', 'sms', 'whatsapp')),
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'delivered' CHECK (delivery_status IN ('queued', 'delivered', 'failed', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 1,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_target ON notifications(restaurant_id, user_id, guest_session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  in_app_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  web_push_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sms_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  quiet_hours_start TEXT,
  quiet_hours_end TEXT
);

CREATE TABLE IF NOT EXISTS jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_jobs_pending ON jobs(status, run_after) WHERE status IN ('queued', 'failed');

INSERT INTO schema_migrations (filename) VALUES ('0004_customers_loyalty_ops.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0005_rls_policies.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0005: PostgreSQL Row-Level Security (RLS) Defense-in-Depth
-- ============================================================================
-- Creates non-superuser application DB role `qrdine_app` so RLS is NEVER bypassed
-- during normal application transactions. Tenant context is transaction-scoped
-- via `SET LOCAL app.current_restaurant_id = '<uuid>'` and `SET LOCAL app.is_super_admin = 'true'|'false'`.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qrdine_app') THEN
    CREATE ROLE qrdine_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO qrdine_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qrdine_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qrdine_app;

CREATE OR REPLACE FUNCTION app_current_restaurant_id() RETURNS UUID AS $$
DECLARE
  val TEXT;
BEGIN
  val := current_setting('app.current_restaurant_id', true);
  IF val IS NULL OR val = '' THEN
    RETURN NULL;
  END IF;
  RETURN val::UUID;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION app_is_super_admin() RETURNS BOOLEAN AS $$
BEGIN
  RETURN COALESCE(current_setting('app.is_super_admin', true), 'false') = 'true';
END;
$$ LANGUAGE plpgsql STABLE;

-- Apply strict tenant isolation RLS on every tenant-owned table
DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY[
    'tenant_domains',
    'restaurant_settings',
    'restaurant_memberships',
    'subscriptions',
    'invoices',
    'coupon_redemptions',
    'staff_activity_logs',
    'menu_categories',
    'menu_items',
    'item_variants',
    'item_addons',
    'combos',
    'menu_versions',
    'menu_item_availability',
    'table_zones',
    'restaurant_tables',
    'table_layout_positions',
    'qr_tokens',
    'table_sessions',
    'guest_sessions',
    'service_requests',
    'order_sequences',
    'orders',
    'order_access_tokens',
    'order_items',
    'order_item_modifiers',
    'order_status_history',
    'kitchen_stations',
    'order_station_items',
    'kitchen_events',
    'order_pings',
    'payments',
    'payment_transactions',
    'cash_verifications',
    'refunds',
    'payment_ledger_entries',
    'customers',
    'customer_identity_links',
    'customer_order_links',
    'loyalty_programs',
    'loyalty_accounts',
    'loyalty_transactions',
    'loyalty_rewards',
    'restaurant_coupons',
    'customer_feedback',
    'complaints',
    'complaint_messages',
    'expenses',
    'inventory_items',
    'stock_movements',
    'daily_closings',
    'staff_shifts',
    'staff_attendance',
    'reservations',
    'waitlist_entries'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id()) WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())',
      t
    );
  END LOOP;
END $$;

-- Tables where restaurant_id can be NULL (platform library / platform audit / notifications / jobs)
ALTER TABLE food_image_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE food_image_assets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS food_images_policy ON food_image_assets;
CREATE POLICY food_images_policy ON food_image_assets
  USING (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id());

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_logs_policy ON audit_logs;
CREATE POLICY audit_logs_policy ON audit_logs
  USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id() OR restaurant_id IS NULL);

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notifications_policy ON notifications;
CREATE POLICY notifications_policy ON notifications
  USING (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id());

ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS jobs_policy ON jobs;
CREATE POLICY jobs_policy ON jobs
  USING (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id());

ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS idempotency_keys_policy ON idempotency_keys;
CREATE POLICY idempotency_keys_policy ON idempotency_keys
  USING (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id());

-- Narrow SECURITY DEFINER resolvers for opaque-token / pre-tenant-context lookup
CREATE OR REPLACE FUNCTION resolve_qr_context(p_opaque_code TEXT)
RETURNS TABLE (
  qr_id UUID,
  restaurant_id UUID,
  restaurant_slug TEXT,
  restaurant_name TEXT,
  onboarding_status TEXT,
  operational_status TEXT,
  table_id UUID,
  table_number TEXT,
  table_display_name TEXT,
  qr_type TEXT,
  is_active BOOLEAN
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    q.id,
    r.id,
    r.slug,
    r.name,
    r.onboarding_status,
    r.operational_status,
    t.id,
    t.table_number,
    t.display_name,
    q.qr_type,
    q.is_active
  FROM qr_tokens q
  JOIN restaurants r ON r.id = q.restaurant_id
  LEFT JOIN restaurant_tables t ON t.id = q.table_id
  WHERE q.opaque_code = p_opaque_code
  LIMIT 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION get_user_memberships_for_auth(p_user_id UUID)
RETURNS TABLE (
  membership_id UUID,
  restaurant_id UUID,
  restaurant_slug TEXT,
  restaurant_name TEXT,
  onboarding_status TEXT,
  role_code TEXT,
  membership_status TEXT
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    m.id,
    r.id,
    r.slug,
    r.name,
    r.onboarding_status,
    m.role_code,
    m.status
  FROM restaurant_memberships m
  JOIN restaurants r ON r.id = m.restaurant_id
  WHERE m.user_id = p_user_id AND m.status = 'active'
  ORDER BY m.created_at ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION resolve_order_access_token(p_token_hash TEXT)
RETURNS TABLE (
  restaurant_id UUID,
  order_id UUID,
  expires_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT o.restaurant_id, o.order_id, o.expires_at
  FROM order_access_tokens o
  WHERE o.token_hash = p_token_hash
  LIMIT 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION resolve_guest_session_token(p_token_hash TEXT)
RETURNS TABLE (
  session_id UUID,
  restaurant_id UUID,
  table_id UUID,
  table_session_id UUID,
  customer_user_id UUID,
  channel TEXT,
  expires_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT g.id, g.restaurant_id, g.table_id, g.table_session_id, g.customer_user_id, g.channel, g.expires_at
  FROM guest_sessions g
  WHERE g.session_token_hash = p_token_hash
  LIMIT 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

INSERT INTO schema_migrations (filename) VALUES ('0005_rls_policies.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0006_phase2_hardening.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0006: Phase 2 Production Hardening (RLS, Grants, Indexes, Recovery)
-- ============================================================================

-- Ensure application role can read sequences & execute functions in real PostgreSQL
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qrdine_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO qrdine_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO qrdine_app;

-- Enforce RLS on payment_webhook_events (missed in 0005)
ALTER TABLE payment_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_webhook_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payment_webhook_events_policy ON payment_webhook_events;
CREATE POLICY payment_webhook_events_policy ON payment_webhook_events
  USING (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id());

-- Email verification timestamp & password reset tokens
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  requested_ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_tokens(user_id, expires_at);

-- High-scale indexes for analytics, order feeds, monthly quota checks & ledger closing
CREATE INDEX IF NOT EXISTS idx_orders_rest_created ON orders(restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_rest_bdate_status ON orders(restaurant_id, business_date, status);
CREATE INDEX IF NOT EXISTS idx_payment_ledger_rest_bdate ON payment_ledger_entries(restaurant_id, business_date, entry_type);
CREATE INDEX IF NOT EXISTS idx_menu_items_published ON menu_items(restaurant_id, is_published, availability_status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_tx_order ON loyalty_transactions(restaurant_id, order_id, tx_type);

INSERT INTO schema_migrations (filename) VALUES ('0006_phase2_hardening.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0007_phase3_launch.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0007: Phase 3 Live Launch (Email Verification, Delivery Logs, Ops)
-- ============================================================================

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_verif_user ON email_verification_tokens(user_id, expires_at);

CREATE TABLE IF NOT EXISTS email_delivery_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  recipient_email TEXT NOT NULL,
  template_code TEXT NOT NULL,
  subject TEXT NOT NULL,
  provider TEXT NOT NULL, -- 'resend' | 'smtp' | 'dev_log' | 'unconfigured'
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  provider_message_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_logs_status_created ON email_delivery_logs(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_logs_rest ON email_delivery_logs(restaurant_id, created_at DESC);

ALTER TABLE email_delivery_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_delivery_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_delivery_logs_policy ON email_delivery_logs;
CREATE POLICY email_delivery_logs_policy ON email_delivery_logs
  USING (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id IS NULL OR restaurant_id = app_current_restaurant_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON email_verification_tokens TO qrdine_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON email_delivery_logs TO qrdine_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qrdine_app;

INSERT INTO schema_migrations (filename) VALUES ('0007_phase3_launch.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0008_supabase_hardening.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0008: Supabase / managed-Postgres exposure hardening
-- ----------------------------------------------------------------------------
-- QR Dine talks to Postgres ONLY through its own server (role `qrdine_app`).
-- Supabase additionally exposes the `public` schema through PostgREST to the
-- `anon` / `authenticated` roles. This migration makes sure those roles can
-- never read or write QR Dine data (users, password hashes, orders, ...).
-- Safe to run on plain PostgreSQL / PGlite (Supabase-only roles are optional).
-- Idempotent: can be re-run after adding new tables.
-- ============================================================================

-- 1) Allow the connecting (owner) role to `SET ROLE qrdine_app` (needed when it is not a superuser).
DO $$
BEGIN
  BEGIN
    EXECUTE format('GRANT qrdine_app TO %I', current_user);
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Could not grant qrdine_app to %: %', current_user, SQLERRM;
  END;
END $$;

-- 2) Remove all PostgREST-facing privileges from Supabase API roles.
DO $$
DECLARE
  r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- 3) SECURITY DEFINER lookup helpers must only be callable by the app role (not PUBLIC / RPC).
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO qrdine_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO qrdine_app;

-- 4) Defense in depth: enable RLS on every remaining public table, allowing only `qrdine_app`.
--    (Tables that already have tenant policies from 0005-0007 are skipped.)
DO $$
DECLARE
  t RECORD;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
    EXECUTE format('DROP POLICY IF EXISTS app_role_only ON public.%I', t.relname);
    EXECUTE format(
      'CREATE POLICY app_role_only ON public.%I FOR ALL TO qrdine_app USING (true) WITH CHECK (true)',
      t.relname
    );
  END LOOP;
END $$;

-- 5) Public storage bucket for restaurant food photos (Supabase only).
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public)
    VALUES ('menu-images', 'menu-images', TRUE)
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

INSERT INTO schema_migrations (filename) VALUES ('0008_supabase_hardening.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0009_tenant_branches.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0009: Phase 3 Tenant Branch Management & RLS
-- ============================================================================

CREATE TABLE IF NOT EXISTS restaurant_branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  address TEXT,
  city TEXT,
  phone TEXT,
  is_main BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, code)
);

CREATE INDEX IF NOT EXISTS idx_branches_rest ON restaurant_branches(restaurant_id, is_active);

-- Ensure every existing restaurant has a MAIN branch
INSERT INTO restaurant_branches (restaurant_id, code, name, address, city, phone, is_main, is_active)
SELECT r.id, 'MAIN', r.name || ' - Main Branch', r.address, r.city, r.phone, TRUE, TRUE
FROM restaurants r
WHERE NOT EXISTS (
  SELECT 1 FROM restaurant_branches b WHERE b.restaurant_id = r.id
);

ALTER TABLE restaurant_branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE restaurant_branches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON restaurant_branches;
CREATE POLICY tenant_isolation_policy ON restaurant_branches
  USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON restaurant_branches TO qrdine_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qrdine_app;

INSERT INTO schema_migrations (filename) VALUES ('0009_tenant_branches.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0010_phase5_finance.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0010: Phase 5 Billing, Payments, Invoices & Financial Reconciliation
-- ============================================================================

-- Extend invoices with billing periods, line items, and notes
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS billing_period_start TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS billing_period_end TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS line_items JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS notes TEXT;

CREATE INDEX IF NOT EXISTS idx_invoices_status_due ON invoices(status, due_date);

-- Extend payments with retry tracking, failure reason, and reconciliation audit fields
ALTER TABLE payments ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS last_retry_at TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS failure_reason TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reconciled_at TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reconciled_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_payments_status_created ON payments(status, created_at DESC);

-- Platform-wide financial reconciliation audit runs
CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  total_checked INTEGER NOT NULL DEFAULT 0,
  discrepancy_count INTEGER NOT NULL DEFAULT 0,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_recon_runs_created ON reconciliation_runs(created_at DESC);

ALTER TABLE reconciliation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE reconciliation_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_role_only ON reconciliation_runs;
CREATE POLICY app_role_only ON reconciliation_runs
  FOR ALL TO qrdine_app
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON reconciliation_runs TO qrdine_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qrdine_app;

INSERT INTO schema_migrations (filename) VALUES ('0010_phase5_finance.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0011_phase6_support_and_comms.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0011: Phase 6 Customer, Staff, Support Tickets, Announcements
-- ============================================================================

ALTER TABLE complaints ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES restaurant_branches(id) ON DELETE SET NULL;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS linked_ticket_id UUID;

CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number TEXT NOT NULL UNIQUE,
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES restaurant_branches(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  linked_complaint_id UUID REFERENCES complaints(id) ON DELETE SET NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'other'
    CHECK (category IN ('onboarding', 'billing', 'technical', 'order_issue', 'account', 'other')),
  priority TEXT NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'pending', 'in_progress', 'resolved', 'closed')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  assigned_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  first_responded_at TIMESTAMPTZ,
  due_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, priority, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_rest ON support_tickets(restaurant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_ticket_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  sender_role TEXT NOT NULL,
  is_internal_note BOOLEAN NOT NULL DEFAULT FALSE,
  message TEXT NOT NULL,
  attachment_url TEXT,
  email_sent BOOLEAN NOT NULL DEFAULT FALSE,
  email_delivery_status TEXT CHECK (email_delivery_status IN ('sent', 'failed', 'skipped', 'not_applicable')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ticket_msgs_ticket ON support_ticket_messages(ticket_id, created_at ASC);

CREATE TABLE IF NOT EXISTS platform_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target_scope TEXT NOT NULL DEFAULT 'all' CHECK (target_scope IN ('all', 'selected')),
  target_restaurant_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  priority TEXT NOT NULL DEFAULT 'info' CHECK (priority IN ('info', 'warning', 'urgent')),
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS announcement_reads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  announcement_id UUID NOT NULL REFERENCES platform_announcements(id) ON DELETE CASCADE,
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  read_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (announcement_id, restaurant_id)
);

CREATE TABLE IF NOT EXISTS support_access_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  granted_to_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  granted_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_support_grants_rest ON support_access_grants(restaurant_id, expires_at DESC);

-- Strict RLS on all new tables
ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tickets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS support_tickets_policy ON support_tickets;
CREATE POLICY support_tickets_policy ON support_tickets
  USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id());

ALTER TABLE support_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_ticket_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS support_ticket_messages_policy ON support_ticket_messages;
CREATE POLICY support_ticket_messages_policy ON support_ticket_messages
  USING (
    app_is_super_admin()
    OR EXISTS (
      SELECT 1 FROM support_tickets st
      WHERE st.id = support_ticket_messages.ticket_id
        AND st.restaurant_id = app_current_restaurant_id()
    )
  )
  WITH CHECK (
    app_is_super_admin()
    OR EXISTS (
      SELECT 1 FROM support_tickets st
      WHERE st.id = support_ticket_messages.ticket_id
        AND st.restaurant_id = app_current_restaurant_id()
    )
  );

ALTER TABLE platform_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_announcements FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_announcements_read_policy ON platform_announcements;
CREATE POLICY platform_announcements_read_policy ON platform_announcements
  FOR SELECT
  USING (
    app_is_super_admin()
    OR (
      is_published = TRUE
      AND scheduled_for <= NOW()
      AND (
        target_scope = 'all'
        OR (app_current_restaurant_id() IS NOT NULL AND target_restaurant_ids @> to_jsonb(app_current_restaurant_id()::text))
      )
    )
  );
DROP POLICY IF EXISTS platform_announcements_write_policy ON platform_announcements;
CREATE POLICY platform_announcements_write_policy ON platform_announcements
  FOR ALL
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

ALTER TABLE announcement_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcement_reads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS announcement_reads_policy ON announcement_reads;
CREATE POLICY announcement_reads_policy ON announcement_reads
  USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id());

ALTER TABLE support_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_access_grants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS support_access_grants_policy ON support_access_grants;
CREATE POLICY support_access_grants_policy ON support_access_grants
  USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON support_tickets TO qrdine_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON support_ticket_messages TO qrdine_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_announcements TO qrdine_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON announcement_reads TO qrdine_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON support_access_grants TO qrdine_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qrdine_app;

INSERT INTO schema_migrations (filename) VALUES ('0011_phase6_support_and_comms.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0012_phase7_platform_config.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0012: Phase 7 Platform Configuration & Control Center
-- ============================================================================

CREATE TABLE IF NOT EXISTS platform_settings (
  id TEXT PRIMARY KEY CHECK (id = 'global'),
  -- A. General Platform Settings
  platform_name TEXT NOT NULL DEFAULT 'QR Dine',
  platform_display_name TEXT NOT NULL DEFAULT 'QR Dine — Smart Restaurant Ordering',
  platform_logo_url TEXT,
  support_email TEXT NOT NULL DEFAULT 'support@qrdine.app',
  support_phone TEXT,
  default_timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
  default_locale TEXT NOT NULL DEFAULT 'en-BD',
  default_currency TEXT NOT NULL DEFAULT 'BDT',
  date_format TEXT NOT NULL DEFAULT 'DD MMM YYYY',
  time_format TEXT NOT NULL DEFAULT '12h',
  platform_description TEXT NOT NULL DEFAULT 'Multi-tenant QR ordering, KDS, POS, and restaurant operations platform.',
  public_website_url TEXT NOT NULL DEFAULT 'https://qrdine.app',
  default_operational_status TEXT NOT NULL DEFAULT 'open'
    CHECK (default_operational_status IN ('open', 'busy', 'paused')),

  -- C. System Defaults & Platform Limits (for new tenants / fallback defaults; never overrides active plan entitlements)
  default_trial_days INTEGER NOT NULL DEFAULT 14 CHECK (default_trial_days BETWEEN 0 AND 90),
  default_branch_limit INTEGER NOT NULL DEFAULT 1 CHECK (default_branch_limit BETWEEN 1 AND 100),
  default_staff_limit INTEGER NOT NULL DEFAULT 5 CHECK (default_staff_limit BETWEEN 1 AND 500),
  default_storage_mb INTEGER NOT NULL DEFAULT 250 CHECK (default_storage_mb BETWEEN 50 AND 102400),
  default_menu_items_limit INTEGER NOT NULL DEFAULT 50 CHECK (default_menu_items_limit BETWEEN 5 AND 5000),
  default_monthly_order_limit INTEGER NOT NULL DEFAULT 500 CHECK (default_monthly_order_limit BETWEEN 50 AND 1000000),
  max_upload_size_mb INTEGER NOT NULL DEFAULT 2 CHECK (max_upload_size_mb BETWEEN 1 AND 25),
  session_ttl_hours INTEGER NOT NULL DEFAULT 168 CHECK (session_ttl_hours BETWEEN 1 AND 720),
  api_rate_limit_per_min INTEGER NOT NULL DEFAULT 120 CHECK (api_rate_limit_per_min BETWEEN 20 AND 5000),
  support_access_default_hours INTEGER NOT NULL DEFAULT 4 CHECK (support_access_default_hours BETWEEN 1 AND 72),

  -- E. Email & Notification Configuration (non-secret metadata only)
  email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  email_provider TEXT NOT NULL DEFAULT 'auto' CHECK (email_provider IN ('auto', 'resend', 'smtp', 'disabled')),
  email_sender_name TEXT NOT NULL DEFAULT 'QR Dine',
  email_sender_address TEXT NOT NULL DEFAULT 'no-reply@qrdine.app',
  email_reply_to TEXT,
  notify_on_new_order BOOLEAN NOT NULL DEFAULT TRUE,
  notify_on_order_ready BOOLEAN NOT NULL DEFAULT TRUE,
  notify_on_subscription_events BOOLEAN NOT NULL DEFAULT TRUE,
  sms_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  sms_provider TEXT NOT NULL DEFAULT 'none' CHECK (sms_provider IN ('none', 'sslwireless', 'twilio')),

  -- F. Maintenance Mode & Operational Controls
  maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
  maintenance_message TEXT NOT NULL DEFAULT 'QR Dine is undergoing scheduled maintenance. Please try again shortly.',
  maintenance_reason TEXT,
  maintenance_started_at TIMESTAMPTZ,
  maintenance_scheduled_end TIMESTAMPTZ,
  emergency_notice TEXT,
  read_only_mode BOOLEAN NOT NULL DEFAULT FALSE,

  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO platform_settings (id) VALUES ('global') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS platform_feature_flags (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('core', 'ordering', 'operations', 'admin', 'growth', 'integrations')),
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_critical BOOLEAN NOT NULL DEFAULT FALSE,
  dependencies JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO platform_feature_flags (code, name, description, category, is_enabled, is_critical, dependencies) VALUES
  ('super_admin', 'Super Admin Control Plane', 'Core platform administration console and tenant governance.', 'core', TRUE, TRUE, '[]'::jsonb),
  ('restaurant_admin', 'Restaurant Admin Portal', 'Tenant back-office dashboard for menu, staff, tables, and orders.', 'core', TRUE, TRUE, '[]'::jsonb),
  ('customer_qr_ordering', 'Customer QR Ordering', 'Public QR menu browsing, cart, checkout, and order tracking.', 'ordering', TRUE, FALSE, '["restaurant_admin"]'::jsonb),
  ('kds', 'Kitchen Display System (KDS)', 'Real-time kitchen order queue and status progression.', 'operations', TRUE, FALSE, '["restaurant_admin"]'::jsonb),
  ('pos', 'Counter & POS Ordering', 'Staff point-of-sale counter order entry and cash verification.', 'operations', TRUE, FALSE, '["restaurant_admin"]'::jsonb),
  ('waiter_management', 'Waiter & Service Requests', 'Table waiter calls, bill requests, and floor coordination.', 'operations', TRUE, FALSE, '["customer_qr_ordering"]'::jsonb),
  ('subscriptions', 'Subscription & Plan System', 'Tenant plan billing, trials, renewals, and entitlement checks.', 'admin', TRUE, TRUE, '["super_admin"]'::jsonb),
  ('coupons', 'Coupons & Promo Codes', 'Platform and restaurant promotional discount codes.', 'growth', TRUE, FALSE, '["subscriptions"]'::jsonb),
  ('support_center', 'Customer Support Center', 'Support tickets, complaints escalation, and customer oversight.', 'admin', TRUE, FALSE, '["super_admin"]'::jsonb),
  ('announcements', 'Platform Announcements', 'Broadcast operational notices to restaurant dashboards.', 'admin', TRUE, FALSE, '["restaurant_admin"]'::jsonb),
  ('analytics', 'Analytics & Reporting', 'Revenue, order, and kitchen performance analytics.', 'growth', TRUE, FALSE, '["restaurant_admin"]'::jsonb),
  ('payment_integrations', 'Online Payment Integrations', 'SSLCommerz online checkout, IPN webhooks, and refunds.', 'integrations', TRUE, FALSE, '["customer_qr_ordering"]'::jsonb)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS platform_integrations (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('payments', 'email', 'sms', 'database', 'storage')),
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  mode TEXT NOT NULL DEFAULT 'sandbox' CHECK (mode IN ('sandbox', 'production', 'managed', 'local')),
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_checked_at TIMESTAMPTZ,
  last_check_status TEXT NOT NULL DEFAULT 'unverified' CHECK (last_check_status IN ('verified', 'failed', 'unverified')),
  last_error TEXT,
  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO platform_integrations (code, name, provider, category, is_enabled, mode, config_json) VALUES
  ('sslcommerz', 'SSLCommerz Payment Gateway', 'SSLCommerz', 'payments', TRUE, 'sandbox', '{"supportedCurrencies":["BDT"],"webhookEnabled":true}'::jsonb),
  ('email_delivery', 'Transactional Email Delivery', 'Resend / SMTP', 'email', TRUE, 'managed', '{"supportsResend":true,"supportsSmtp":true}'::jsonb),
  ('sms_gateway', 'SMS Notification Gateway', 'Unconfigured', 'sms', FALSE, 'sandbox', '{"supportedProviders":["sslwireless","twilio"]}'::jsonb),
  ('supabase_db', 'PostgreSQL / Supabase Database', 'Supabase PostgreSQL', 'database', TRUE, 'managed', '{"rlsEnforced":true}'::jsonb),
  ('storage_service', 'Media & Menu Image Storage', 'Supabase Storage / Local', 'storage', TRUE, 'managed', '{"allowedMime":["image/png","image/jpeg","image/webp"]}'::jsonb)
ON CONFLICT (code) DO NOTHING;

-- Strict RLS on all Phase 7 tables (Super Admin only)
ALTER TABLE platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_settings_super_admin ON platform_settings;
CREATE POLICY platform_settings_super_admin ON platform_settings
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

ALTER TABLE platform_feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_feature_flags FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_feature_flags_super_admin ON platform_feature_flags;
CREATE POLICY platform_feature_flags_super_admin ON platform_feature_flags
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

ALTER TABLE platform_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_integrations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_integrations_super_admin ON platform_integrations;
CREATE POLICY platform_integrations_super_admin ON platform_integrations
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

-- Safe read-only SECURITY DEFINER function for public/middleware maintenance check (exposes ONLY non-privileged maintenance state)
CREATE OR REPLACE FUNCTION get_public_maintenance_status()
RETURNS TABLE (
  maintenance_mode BOOLEAN,
  maintenance_message TEXT,
  maintenance_scheduled_end TIMESTAMPTZ,
  emergency_notice TEXT,
  read_only_mode BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    ps.maintenance_mode,
    ps.maintenance_message,
    ps.maintenance_scheduled_end,
    ps.emergency_notice,
    ps.read_only_mode
  FROM platform_settings ps
  WHERE ps.id = 'global'
  LIMIT 1;
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON platform_settings, platform_feature_flags, platform_integrations TO qrdine_app;
GRANT EXECUTE ON FUNCTION get_public_maintenance_status() TO qrdine_app;

INSERT INTO schema_migrations (filename) VALUES ('0012_phase7_platform_config.sql') ON CONFLICT (filename) DO NOTHING;

-- >>>>>>>>>> 0013_phase8_security_center.sql >>>>>>>>>>
-- ============================================================================
-- Migration 0013: Phase 8 Security & Audit Center
-- ============================================================================

CREATE TABLE IF NOT EXISTS security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (
    category IN ('authentication', 'privileged_access', 'platform_config', 'api_protection', 'tenant_security')
  ),
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'low' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE SET NULL,
  ip_address TEXT,
  source TEXT NOT NULL DEFAULT 'server',
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_events_created ON security_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_cat_sev ON security_events(category, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_actor ON security_events(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_rest ON security_events(restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_type ON security_events(event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS security_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_type TEXT NOT NULL,
  dedup_key TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'acknowledged', 'investigating', 'resolved', 'dismissed')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  evidence_summary TEXT NOT NULL,
  related_event_count INTEGER NOT NULL DEFAULT 1 CHECK (related_event_count >= 1),
  last_event_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cooldown_until TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE SET NULL,
  assigned_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  resolved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  investigation_notes TEXT,
  resolution_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_alerts_status ON security_alerts(status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_alerts_dedup ON security_alerts(dedup_key, status, cooldown_until DESC);
CREATE INDEX IF NOT EXISTS idx_security_alerts_rest ON security_alerts(restaurant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS security_alert_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL REFERENCES security_alerts(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  from_status TEXT,
  to_status TEXT NOT NULL CHECK (to_status IN ('new', 'acknowledged', 'investigating', 'resolved', 'dismissed')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_alert_hist_alert ON security_alert_history(alert_id, created_at DESC);

-- Strict FORCE ROW LEVEL SECURITY (Super Admin only; no tenant or public direct access)
ALTER TABLE security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS security_events_super_admin ON security_events;
CREATE POLICY security_events_super_admin ON security_events
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

ALTER TABLE security_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_alerts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS security_alerts_super_admin ON security_alerts;
CREATE POLICY security_alerts_super_admin ON security_alerts
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

ALTER TABLE security_alert_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_alert_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS security_alert_history_super_admin ON security_alert_history;
CREATE POLICY security_alert_history_super_admin ON security_alert_history
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

GRANT SELECT, INSERT, UPDATE ON security_events, security_alerts, security_alert_history TO qrdine_app;

INSERT INTO schema_migrations (filename) VALUES ('0013_phase8_security_center.sql') ON CONFLICT (filename) DO NOTHING;

-- Re-apply API-role lockdown to schema_migrations itself (created above).
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_role_only ON schema_migrations;
CREATE POLICY app_role_only ON schema_migrations FOR ALL TO qrdine_app USING (true) WITH CHECK (true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON schema_migrations FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON schema_migrations FROM authenticated;
  END IF;
END $$;
