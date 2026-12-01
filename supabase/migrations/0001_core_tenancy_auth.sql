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
