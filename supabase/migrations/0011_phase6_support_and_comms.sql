-- ============================================================================
-- Migration 0011: Phase 6 Customer, Staff, Support Tickets, Announcements
-- ============================================================================

ALTER TABLE complaints ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES restaurant_branches(id) ON DELETE SET NULL;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS linked_ticket_id UUID;

CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number TEXT NOT NULL UNIQUE,
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES restaurant_branches(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  linked_complaint_id UUID REFERENCES complaints(id) ON DELETE SET NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'other'
    CHECK (category IN ('onboarding', 'billing', 'technical', 'order_issue', 'account', 'other')),
  priority TEXT NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'pending', 'in_progress', 'resolved', 'closed')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  assigned_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  first_responded_at TIMESTAMPTZ,
  due_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, priority, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_rest ON support_tickets(restaurant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_ticket_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  sender_role TEXT NOT NULL,
  is_internal_note BOOLEAN NOT NULL DEFAULT FALSE,
  message TEXT NOT NULL,
  attachment_url TEXT,
  email_sent BOOLEAN NOT NULL DEFAULT FALSE,
  email_delivery_status TEXT CHECK (email_delivery_status IN ('sent', 'failed', 'skipped', 'not_applicable')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ticket_msgs_ticket ON support_ticket_messages(ticket_id, created_at ASC);

CREATE TABLE IF NOT EXISTS platform_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target_scope TEXT NOT NULL DEFAULT 'all' CHECK (target_scope IN ('all', 'selected')),
  target_restaurant_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  priority TEXT NOT NULL DEFAULT 'info' CHECK (priority IN ('info', 'warning', 'urgent')),
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS announcement_reads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  announcement_id UUID NOT NULL REFERENCES platform_announcements(id) ON DELETE CASCADE,
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  read_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (announcement_id, restaurant_id)
);

CREATE TABLE IF NOT EXISTS support_access_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  granted_to_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  granted_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_support_grants_rest ON support_access_grants(restaurant_id, expires_at DESC);

-- Strict RLS on all new tables
ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tickets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS support_tickets_policy ON support_tickets;
CREATE POLICY support_tickets_policy ON support_tickets
  USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id());

ALTER TABLE support_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_ticket_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS support_ticket_messages_policy ON support_ticket_messages;
CREATE POLICY support_ticket_messages_policy ON support_ticket_messages
  USING (
    app_is_super_admin()
    OR EXISTS (
      SELECT 1 FROM support_tickets st
      WHERE st.id = support_ticket_messages.ticket_id
        AND st.restaurant_id = app_current_restaurant_id()
    )
  )
  WITH CHECK (
    app_is_super_admin()
    OR EXISTS (
      SELECT 1 FROM support_tickets st
      WHERE st.id = support_ticket_messages.ticket_id
        AND st.restaurant_id = app_current_restaurant_id()
    )
  );

ALTER TABLE platform_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_announcements FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_announcements_read_policy ON platform_announcements;
CREATE POLICY platform_announcements_read_policy ON platform_announcements
  FOR SELECT
  USING (
    app_is_super_admin()
    OR (
      is_published = TRUE
      AND scheduled_for <= NOW()
      AND (
        target_scope = 'all'
        OR (app_current_restaurant_id() IS NOT NULL AND target_restaurant_ids @> to_jsonb(app_current_restaurant_id()::text))
      )
    )
  );
DROP POLICY IF EXISTS platform_announcements_write_policy ON platform_announcements;
CREATE POLICY platform_announcements_write_policy ON platform_announcements
  FOR ALL
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

ALTER TABLE announcement_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcement_reads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS announcement_reads_policy ON announcement_reads;
CREATE POLICY announcement_reads_policy ON announcement_reads
  USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id());

ALTER TABLE support_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_access_grants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS support_access_grants_policy ON support_access_grants;
CREATE POLICY support_access_grants_policy ON support_access_grants
  USING (app_is_super_admin() OR restaurant_id = app_current_restaurant_id())
  WITH CHECK (app_is_super_admin() OR restaurant_id = app_current_restaurant_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON support_tickets TO qrdine_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON support_ticket_messages TO qrdine_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_announcements TO qrdine_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON announcement_reads TO qrdine_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON support_access_grants TO qrdine_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qrdine_app;
