-- ============================================================================
-- Migration 0018: Phase 13 — Pin search_path on all SECURITY DEFINER functions
-- ============================================================================

ALTER FUNCTION resolve_qr_context(TEXT) SET search_path = public, pg_temp;
ALTER FUNCTION get_user_memberships_for_auth(UUID) SET search_path = public, pg_temp;
ALTER FUNCTION resolve_order_access_token(TEXT) SET search_path = public, pg_temp;
ALTER FUNCTION resolve_guest_session_token(TEXT) SET search_path = public, pg_temp;
