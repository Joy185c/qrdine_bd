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
