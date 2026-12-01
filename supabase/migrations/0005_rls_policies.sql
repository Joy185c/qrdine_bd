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
