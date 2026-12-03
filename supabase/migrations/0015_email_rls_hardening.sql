-- Migration 0015: Ensure RLS & FORCE RLS on platform_email_config and email_subscription_plans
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
