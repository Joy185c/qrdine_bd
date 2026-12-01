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
