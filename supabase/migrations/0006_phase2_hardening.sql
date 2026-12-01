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
