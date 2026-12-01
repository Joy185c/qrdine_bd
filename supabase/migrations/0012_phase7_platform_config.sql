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
