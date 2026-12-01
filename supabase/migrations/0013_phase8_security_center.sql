-- ============================================================================
-- Migration 0013: Phase 8 Security & Audit Center
-- ============================================================================

CREATE TABLE IF NOT EXISTS security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (
    category IN ('authentication', 'privileged_access', 'platform_config', 'api_protection', 'tenant_security')
  ),
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'low' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE SET NULL,
  ip_address TEXT,
  source TEXT NOT NULL DEFAULT 'server',
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_events_created ON security_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_cat_sev ON security_events(category, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_actor ON security_events(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_rest ON security_events(restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_type ON security_events(event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS security_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_type TEXT NOT NULL,
  dedup_key TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'acknowledged', 'investigating', 'resolved', 'dismissed')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  evidence_summary TEXT NOT NULL,
  related_event_count INTEGER NOT NULL DEFAULT 1 CHECK (related_event_count >= 1),
  last_event_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cooldown_until TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE SET NULL,
  assigned_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  resolved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  investigation_notes TEXT,
  resolution_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_alerts_status ON security_alerts(status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_alerts_dedup ON security_alerts(dedup_key, status, cooldown_until DESC);
CREATE INDEX IF NOT EXISTS idx_security_alerts_rest ON security_alerts(restaurant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS security_alert_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL REFERENCES security_alerts(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  from_status TEXT,
  to_status TEXT NOT NULL CHECK (to_status IN ('new', 'acknowledged', 'investigating', 'resolved', 'dismissed')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_alert_hist_alert ON security_alert_history(alert_id, created_at DESC);

-- Strict FORCE ROW LEVEL SECURITY (Super Admin only; no tenant or public direct access)
ALTER TABLE security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS security_events_super_admin ON security_events;
CREATE POLICY security_events_super_admin ON security_events
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

ALTER TABLE security_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_alerts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS security_alerts_super_admin ON security_alerts;
CREATE POLICY security_alerts_super_admin ON security_alerts
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

ALTER TABLE security_alert_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_alert_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS security_alert_history_super_admin ON security_alert_history;
CREATE POLICY security_alert_history_super_admin ON security_alert_history
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

GRANT SELECT, INSERT, UPDATE ON security_events, security_alerts, security_alert_history TO qrdine_app;
