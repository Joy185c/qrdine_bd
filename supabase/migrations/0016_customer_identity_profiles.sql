-- ============================================================================
-- Migration 0016: Phase 11 — Customer Identity, Verified Customer & Profiles
-- Additive migration preserving all existing tables, RLS, and qrdine_app role
-- ============================================================================

-- 1. Global User Profile Enhancements
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS default_city TEXT;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS dietary_notes TEXT;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS marketing_consent_updated_at TIMESTAMPTZ;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS account_deactivated_at TIMESTAMPTZ;

-- 2. Tenant-Specific Customer Profile Enhancements
ALTER TABLE customers ADD COLUMN IF NOT EXISTS dietary_preferences JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS spice_preference INTEGER DEFAULT 1 CHECK (spice_preference BETWEEN 0 AND 3);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS marketing_opt_in_at TIMESTAMPTZ;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS marketing_opt_out_at TIMESTAMPTZ;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS last_booking_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_rest_user_unique
  ON customers (restaurant_id, user_id)
  WHERE user_id IS NOT NULL;

-- 3. Authoritative Customer & Branch Links on Reservations
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES restaurant_branches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_reservations_customer_user
  ON reservations (customer_user_id, reserved_for DESC)
  WHERE customer_user_id IS NOT NULL;

-- 4. Customer Consent & Privacy Audit Trail (RLS + FORCE RLS)
CREATE TABLE IF NOT EXISTS customer_consent_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  consent_type TEXT NOT NULL CHECK (consent_type IN ('marketing_email', 'account_privacy', 'account_deactivation')),
  granted BOOLEAN NOT NULL,
  source TEXT NOT NULL DEFAULT 'customer_portal',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customer_consent_audit_user ON customer_consent_audit(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_consent_audit_rest ON customer_consent_audit(restaurant_id, created_at DESC);

ALTER TABLE customer_consent_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_consent_audit FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS customer_consent_audit_isolation ON customer_consent_audit;
CREATE POLICY customer_consent_audit_isolation ON customer_consent_audit
  USING (
    app_is_super_admin()
    OR restaurant_id = app_current_restaurant_id()
    OR (restaurant_id IS NULL AND current_setting('app.current_restaurant_id', true) IS NOT NULL)
  )
  WITH CHECK (
    app_is_super_admin()
    OR restaurant_id = app_current_restaurant_id()
    OR restaurant_id IS NULL
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON customer_consent_audit TO qrdine_app;
