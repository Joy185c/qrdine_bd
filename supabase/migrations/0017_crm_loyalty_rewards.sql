-- ============================================================================
-- Migration 0017: Phase 12 — Customer CRM, Loyalty & Rewards System
-- Additive migration preserving all existing tables, RLS, and qrdine_app role
-- ============================================================================

-- 1. Configurable Tiers, Minimum Spend & Caps on Loyalty Programs
ALTER TABLE loyalty_programs ADD COLUMN IF NOT EXISTS silver_threshold_points INTEGER NOT NULL DEFAULT 500 CHECK (silver_threshold_points >= 0);
ALTER TABLE loyalty_programs ADD COLUMN IF NOT EXISTS gold_threshold_points INTEGER NOT NULL DEFAULT 2000 CHECK (gold_threshold_points >= 0);
ALTER TABLE loyalty_programs ADD COLUMN IF NOT EXISTS min_order_poisha_for_earn BIGINT NOT NULL DEFAULT 0 CHECK (min_order_poisha_for_earn >= 0);
ALTER TABLE loyalty_programs ADD COLUMN IF NOT EXISTS max_points_per_order INTEGER CHECK (max_points_per_order IS NULL OR max_points_per_order > 0);

-- 2. Idempotency & Expiry Tracking on Loyalty Ledger
ALTER TABLE loyalty_transactions ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE loyalty_transactions ADD COLUMN IF NOT EXISTS reward_id UUID REFERENCES loyalty_rewards(id) ON DELETE SET NULL;
ALTER TABLE loyalty_transactions ADD COLUMN IF NOT EXISTS remaining_points INTEGER NOT NULL DEFAULT 0;
ALTER TABLE loyalty_transactions ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_tx_idempotency
  ON loyalty_transactions (restaurant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_loyalty_tx_expiry
  ON loyalty_transactions (restaurant_id, loyalty_account_id, expires_at)
  WHERE tx_type = 'earn' AND remaining_points > 0 AND expired_at IS NULL;

-- 3. Loyalty Reward Redemptions (Vouchers)
CREATE TABLE IF NOT EXISTS loyalty_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  loyalty_account_id UUID NOT NULL REFERENCES loyalty_accounts(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  reward_id UUID NOT NULL REFERENCES loyalty_rewards(id) ON DELETE CASCADE,
  points_spent INTEGER NOT NULL CHECK (points_spent > 0),
  voucher_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'used', 'cancelled', 'expired')),
  idempotency_key TEXT NOT NULL,
  used_order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, idempotency_key),
  UNIQUE (restaurant_id, voucher_code)
);
CREATE INDEX IF NOT EXISTS idx_loyalty_redemptions_cust ON loyalty_redemptions(restaurant_id, customer_id, created_at DESC);

ALTER TABLE loyalty_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE loyalty_redemptions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS loyalty_redemptions_tenant_isolation ON loyalty_redemptions;
CREATE POLICY loyalty_redemptions_tenant_isolation ON loyalty_redemptions
  USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON loyalty_redemptions TO qrdine_app;
