-- ============================================================================
-- Migration 0014: QRDine Complete Email Center, Transactional, Marketing & BYOP
-- Additive migration preserving all existing tables, RLS, and qrdine_app role
-- ============================================================================

-- 1. Platform-wide Email Provider & Global Quota Configuration (Super Admin)
CREATE TABLE IF NOT EXISTS platform_email_config (
  id TEXT PRIMARY KEY CHECK (id = 'global'),
  central_provider TEXT NOT NULL DEFAULT 'resend' CHECK (central_provider IN ('resend', 'smtp', 'disabled')),
  central_api_key_encrypted TEXT,
  central_domain TEXT NOT NULL DEFAULT 'notify.qrdine.com',
  central_sender_address TEXT NOT NULL DEFAULT 'orders@notify.qrdine.com',
  central_domain_status TEXT NOT NULL DEFAULT 'pending' CHECK (central_domain_status IN ('pending', 'verified', 'failed')),
  central_dns_records JSONB NOT NULL DEFAULT '[]'::jsonb,
  global_daily_limit INTEGER NOT NULL DEFAULT 10000 CHECK (global_daily_limit >= 0),
  global_monthly_limit INTEGER NOT NULL DEFAULT 250000 CHECK (global_monthly_limit >= 0),
  reserved_transactional_pct INTEGER NOT NULL DEFAULT 70 CHECK (reserved_transactional_pct BETWEEN 10 AND 100),
  marketing_daily_limit INTEGER NOT NULL DEFAULT 3000 CHECK (marketing_daily_limit >= 0),
  usage_alert_threshold_pct INTEGER NOT NULL DEFAULT 80 CHECK (usage_alert_threshold_pct BETWEEN 10 AND 100),
  provider_health_status TEXT NOT NULL DEFAULT 'healthy' CHECK (provider_health_status IN ('healthy', 'degraded', 'outage')),
  last_health_check_at TIMESTAMPTZ,
  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO platform_email_config (id) VALUES ('global') ON CONFLICT (id) DO NOTHING;

-- 2. Configurable Email Subscription Plans
CREATE TABLE IF NOT EXISTS email_subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  service_tier TEXT NOT NULL CHECK (service_tier IN ('standard', 'premium_managed', 'premium_own_provider')),
  monthly_price_poisha BIGINT NOT NULL DEFAULT 0 CHECK (monthly_price_poisha >= 0),
  yearly_price_poisha BIGINT NOT NULL DEFAULT 0 CHECK (yearly_price_poisha >= 0),
  daily_transactional_limit INTEGER NOT NULL DEFAULT 100 CHECK (daily_transactional_limit >= 0),
  monthly_transactional_limit INTEGER NOT NULL DEFAULT 2000 CHECK (monthly_transactional_limit >= 0),
  daily_marketing_limit INTEGER NOT NULL DEFAULT 0 CHECK (daily_marketing_limit >= 0),
  monthly_marketing_limit INTEGER NOT NULL DEFAULT 0 CHECK (monthly_marketing_limit >= 0),
  allow_custom_domain BOOLEAN NOT NULL DEFAULT FALSE,
  allow_own_provider BOOLEAN NOT NULL DEFAULT FALSE,
  allow_marketing BOOLEAN NOT NULL DEFAULT FALSE,
  priority_queue BOOLEAN NOT NULL DEFAULT FALSE,
  overage_price_per_1000_poisha BIGINT NOT NULL DEFAULT 0 CHECK (overage_price_per_1000_poisha >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO email_subscription_plans (
  code, name, description, service_tier,
  monthly_price_poisha, yearly_price_poisha,
  daily_transactional_limit, monthly_transactional_limit,
  daily_marketing_limit, monthly_marketing_limit,
  allow_custom_domain, allow_own_provider, allow_marketing, priority_queue, sort_order
) VALUES
  ('standard_free', 'Standard QRDine Email', 'Free QRDine-managed transactional emails via notify.qrdine.com.', 'standard', 0, 0, 100, 2000, 0, 0, FALSE, FALSE, FALSE, FALSE, 1),
  ('premium_managed', 'Premium QRDine Managed', 'Higher transactional quota, marketing campaigns, custom domain, and priority queue.', 'premium_managed', 99000, 990000, 2000, 40000, 1000, 20000, TRUE, FALSE, TRUE, TRUE, 2),
  ('premium_byop', 'Premium Own Provider (BYOP)', 'Connect your own Resend or SMTP provider with custom domain and marketing campaigns.', 'premium_own_provider', 149000, 1490000, 5000, 100000, 3000, 60000, TRUE, TRUE, TRUE, TRUE, 3)
ON CONFLICT (code) DO NOTHING;

-- 3. Tenant Email Settings & Branding
CREATE TABLE IF NOT EXISTS tenant_email_settings (
  restaurant_id UUID PRIMARY KEY REFERENCES restaurants(id) ON DELETE CASCADE,
  service_mode TEXT NOT NULL DEFAULT 'standard' CHECK (service_mode IN ('standard', 'premium_managed', 'premium_own_provider')),
  plan_id UUID REFERENCES email_subscription_plans(id) ON DELETE SET NULL,
  sender_display_name TEXT,
  sender_address TEXT,
  custom_domain TEXT,
  reply_to_email TEXT,
  reply_to_verified BOOLEAN NOT NULL DEFAULT FALSE,
  brand_accent_color TEXT,
  brand_logo_url TEXT,
  daily_transactional_limit_override INTEGER,
  monthly_transactional_limit_override INTEGER,
  daily_marketing_limit_override INTEGER,
  monthly_marketing_limit_override INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Tenant Email Subscriptions
CREATE TABLE IF NOT EXISTS tenant_email_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES email_subscription_plans(id),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'grace_period', 'suspended', 'cancelled')),
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end TIMESTAMPTZ NOT NULL,
  grace_ends_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tenant_email_subs_rest ON tenant_email_subscriptions(restaurant_id, status, current_period_end DESC);

-- 5. Shop-Owned Email Providers (Encrypted Credentials at Rest)
CREATE TABLE IF NOT EXISTS tenant_email_providers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  provider_type TEXT NOT NULL CHECK (provider_type IN ('resend', 'smtp')),
  display_label TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_address TEXT NOT NULL,
  sending_domain TEXT NOT NULL,
  reply_to_email TEXT,
  smtp_host TEXT,
  smtp_port INTEGER,
  smtp_secure BOOLEAN DEFAULT TRUE,
  smtp_username TEXT,
  credentials_encrypted TEXT NOT NULL,
  credentials_key_version INTEGER NOT NULL DEFAULT 1,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'failed')),
  test_email_sent_at TIMESTAMPTZ,
  test_email_verified_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tenant_email_providers_rest ON tenant_email_providers(restaurant_id, is_active);

-- 6. Domain Verification Records
CREATE TABLE IF NOT EXISTS email_domain_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  provider_id UUID REFERENCES tenant_email_providers(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('central', 'premium_managed', 'shop_owned')),
  domain TEXT NOT NULL,
  provider_domain_id TEXT,
  dns_records JSONB NOT NULL DEFAULT '[]'::jsonb,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'failed')),
  verified_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_domains_rest ON email_domain_records(restaurant_id, scope);

-- 7. Versioned Email Templates (3 permitted categories only)
CREATE TABLE IF NOT EXISTS email_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  template_code TEXT NOT NULL CHECK (template_code IN ('payment_confirmation', 'seat_booking_confirmation', 'marketing_campaign')),
  version INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  subject_template TEXT NOT NULL,
  html_template TEXT NOT NULL,
  text_template TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_templates_code ON email_templates(template_code, restaurant_id, is_active, version DESC);

-- 8. Bounce, Complaint & Unsubscribe Suppressions
CREATE TABLE IF NOT EXISTS email_suppressions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('bounced', 'complained', 'unsubscribed', 'manual')),
  scope TEXT NOT NULL DEFAULT 'tenant' CHECK (scope IN ('global', 'tenant')),
  source_event_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_suppressions_unique
  ON email_suppressions (COALESCE(restaurant_id, '00000000-0000-0000-0000-000000000000'::uuid), LOWER(email), reason);

-- 9. Marketing Campaigns
CREATE TABLE IF NOT EXISTS email_marketing_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  preview_text TEXT,
  body_html TEXT NOT NULL,
  body_text TEXT NOT NULL,
  audience_filter JSONB NOT NULL DEFAULT '{}'::jsonb,
  eligible_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'queued', 'sending', 'completed', 'paused', 'failed')),
  sent_count INTEGER NOT NULL DEFAULT 0,
  delivered_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  scheduled_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_campaigns_rest ON email_marketing_campaigns(restaurant_id, created_at DESC);

-- 10. Durable Email Jobs Queue & Dead-Letter Queue
CREATE TABLE IF NOT EXISTS email_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('transactional', 'marketing')),
  event_type TEXT NOT NULL CHECK (event_type IN ('payment.succeeded', 'seat_booking.confirmed', 'marketing.campaign')),
  idempotency_key TEXT NOT NULL UNIQUE,
  priority INTEGER NOT NULL DEFAULT 10,
  provider_scope TEXT NOT NULL CHECK (provider_scope IN ('central', 'shop_owned')),
  tenant_provider_id UUID REFERENCES tenant_email_providers(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  campaign_id UUID REFERENCES email_marketing_campaigns(id) ON DELETE SET NULL,
  recipient_email TEXT NOT NULL,
  from_header TEXT NOT NULL,
  reply_to TEXT,
  subject TEXT NOT NULL,
  html_body TEXT NOT NULL,
  text_body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'quota_deferred', 'processing', 'sent', 'delivered', 'failed', 'bounced', 'complained', 'dead_letter', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  provider_message_id TEXT,
  last_error TEXT,
  payload_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_jobs_queue ON email_jobs(status, priority ASC, next_attempt_at ASC);
CREATE INDEX IF NOT EXISTS idx_email_jobs_rest ON email_jobs(restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_jobs_provider_msg ON email_jobs(provider_message_id) WHERE provider_message_id IS NOT NULL;

-- 11. Atomic Usage Ledger (Separate Transactional & Marketing, Central & Shop-Owned)
CREATE TABLE IF NOT EXISTS email_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
  usage_month TEXT NOT NULL,
  provider_scope TEXT NOT NULL CHECK (provider_scope IN ('central', 'shop_owned')),
  category TEXT NOT NULL CHECK (category IN ('transactional', 'marketing')),
  sent_count INTEGER NOT NULL DEFAULT 0 CHECK (sent_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_usage_ledger_unique
  ON email_usage_ledger (COALESCE(restaurant_id, '00000000-0000-0000-0000-000000000000'::uuid), usage_date, provider_scope, category);

-- 12. Additive columns on existing email_delivery_logs
ALTER TABLE email_delivery_logs ADD COLUMN IF NOT EXISTS job_id UUID REFERENCES email_jobs(id) ON DELETE SET NULL;
ALTER TABLE email_delivery_logs ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'transactional';
ALTER TABLE email_delivery_logs ADD COLUMN IF NOT EXISTS provider_scope TEXT DEFAULT 'central';
ALTER TABLE email_delivery_logs ADD COLUMN IF NOT EXISTS event_type TEXT;
ALTER TABLE email_delivery_logs ADD COLUMN IF NOT EXISTS campaign_id UUID REFERENCES email_marketing_campaigns(id) ON DELETE SET NULL;
ALTER TABLE email_delivery_logs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE email_delivery_logs DROP CONSTRAINT IF EXISTS email_delivery_logs_status_check;
ALTER TABLE email_delivery_logs ADD CONSTRAINT email_delivery_logs_status_check
  CHECK (status IN ('queued', 'processing', 'sent', 'delivered', 'failed', 'skipped', 'bounced', 'complained', 'dead_letter'));

-- 13. RLS & FORCE RLS on all new tenant-owned and mixed-scope tables
DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY[
    'tenant_email_settings',
    'tenant_email_subscriptions',
    'tenant_email_providers',
    'email_marketing_campaigns',
    'email_jobs'
  ];
  nullable_tenant_tables TEXT[] := ARRAY[
    'email_domain_records',
    'email_templates',
    'email_suppressions',
    'email_usage_ledger'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_isolation ON %I', t, t);
    EXECUTE format(
      'CREATE POLICY %I_tenant_isolation ON %I USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id()) WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())',
      t, t
    );
  END LOOP;

  FOREACH t IN ARRAY nullable_tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_isolation ON %I', t, t);
    EXECUTE format(
      'CREATE POLICY %I_tenant_isolation ON %I USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id() OR (restaurant_id IS NULL AND current_setting(''app.current_restaurant_id'', true) IS NOT NULL)) WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())',
      t, t
    );
  END LOOP;
END $$;

ALTER TABLE platform_email_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_email_config FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_email_config_policy ON platform_email_config;
CREATE POLICY platform_email_config_policy ON platform_email_config
  FOR SELECT USING (app_is_super_admin() OR current_setting('app.current_restaurant_id', true) IS NOT NULL);
DROP POLICY IF EXISTS platform_email_config_admin_write ON platform_email_config;
CREATE POLICY platform_email_config_admin_write ON platform_email_config
  FOR ALL USING (app_is_super_admin()) WITH CHECK (app_is_super_admin());

ALTER TABLE email_subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_subscription_plans FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_subscription_plans_read ON email_subscription_plans;
CREATE POLICY email_subscription_plans_read ON email_subscription_plans
  FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS email_subscription_plans_admin_write ON email_subscription_plans;
CREATE POLICY email_subscription_plans_admin_write ON email_subscription_plans
  FOR ALL USING (app_is_super_admin()) WITH CHECK (app_is_super_admin());

-- Platform-level email config & plans also enforce RLS + FORCE RLS
ALTER TABLE platform_email_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_email_config FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_email_config_policy ON platform_email_config;
CREATE POLICY platform_email_config_policy ON platform_email_config
  USING (app_is_super_admin() OR current_setting('app.current_restaurant_id', true) IS NOT NULL)
  WITH CHECK (app_is_super_admin());

ALTER TABLE email_subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_subscription_plans FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_subscription_plans_policy ON email_subscription_plans;
CREATE POLICY email_subscription_plans_policy ON email_subscription_plans
  FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS email_subscription_plans_write_policy ON email_subscription_plans;
CREATE POLICY email_subscription_plans_write_policy ON email_subscription_plans
  FOR ALL USING (app_is_super_admin()) WITH CHECK (app_is_super_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON
  platform_email_config,
  email_subscription_plans,
  tenant_email_settings,
  tenant_email_subscriptions,
  tenant_email_providers,
  email_domain_records,
  email_templates,
  email_suppressions,
  email_marketing_campaigns,
  email_jobs,
  email_usage_ledger
TO qrdine_app;
