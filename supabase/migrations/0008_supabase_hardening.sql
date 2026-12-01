-- ============================================================================
-- Migration 0008: Supabase / managed-Postgres exposure hardening
-- ----------------------------------------------------------------------------
-- QR Dine talks to Postgres ONLY through its own server (role `qrdine_app`).
-- Supabase additionally exposes the `public` schema through PostgREST to the
-- `anon` / `authenticated` roles. This migration makes sure those roles can
-- never read or write QR Dine data (users, password hashes, orders, ...).
-- Safe to run on plain PostgreSQL / PGlite (Supabase-only roles are optional).
-- Idempotent: can be re-run after adding new tables.
-- ============================================================================

-- 1) Allow the connecting (owner) role to `SET ROLE qrdine_app` (needed when it is not a superuser).
DO $$
BEGIN
  BEGIN
    EXECUTE format('GRANT qrdine_app TO %I', current_user);
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Could not grant qrdine_app to %: %', current_user, SQLERRM;
  END;
END $$;

-- 2) Remove all PostgREST-facing privileges from Supabase API roles.
DO $$
DECLARE
  r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- 3) SECURITY DEFINER lookup helpers must only be callable by the app role (not PUBLIC / RPC).
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO qrdine_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO qrdine_app;

-- 4) Defense in depth: enable RLS on every remaining public table, allowing only `qrdine_app`.
--    (Tables that already have tenant policies from 0005-0007 are skipped.)
DO $$
DECLARE
  t RECORD;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
    EXECUTE format('DROP POLICY IF EXISTS app_role_only ON public.%I', t.relname);
    EXECUTE format(
      'CREATE POLICY app_role_only ON public.%I FOR ALL TO qrdine_app USING (true) WITH CHECK (true)',
      t.relname
    );
  END LOOP;
END $$;

-- 5) Public storage bucket for restaurant food photos (Supabase only).
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public)
    VALUES ('menu-images', 'menu-images', TRUE)
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
