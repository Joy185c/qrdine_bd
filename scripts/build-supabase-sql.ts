import fs from 'fs';
import path from 'path';

/**
 * Builds ONE self-contained SQL file (all migrations 0001..N in order) that can be pasted
 * into the Supabase SQL Editor (or run via psql). It also records every migration in
 * `schema_migrations`, so the app will NOT try to re-run them on first boot.
 *
 * Usage: npm run db:build-sql
 */
const migrationsDir = path.resolve(process.cwd(), 'supabase', 'migrations');
const outFile = path.resolve(process.cwd(), 'supabase', 'qrdine_supabase_full.sql');

const files = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort();

const parts: string[] = [];
parts.push(`-- ============================================================================
-- QR DINE — FULL DATABASE SETUP (generated ${new Date().toISOString()})
-- Run this ONCE in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- Contains migrations: ${files.join(', ')}
-- Safe to re-run (all statements are idempotent).
-- ============================================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`);

for (const file of files) {
  const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8').trim();
  parts.push(`-- >>>>>>>>>> ${file} >>>>>>>>>>\n${sql}\n`);
  parts.push(
    `INSERT INTO schema_migrations (filename) VALUES ('${file.replace(/'/g, "''")}') ON CONFLICT (filename) DO NOTHING;\n`
  );
}

parts.push(`-- Re-apply API-role lockdown to schema_migrations itself (created above).
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_role_only ON schema_migrations;
CREATE POLICY app_role_only ON schema_migrations FOR ALL TO qrdine_app USING (true) WITH CHECK (true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON schema_migrations FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON schema_migrations FROM authenticated;
  END IF;
END $$;
`);

fs.writeFileSync(outFile, parts.join('\n'), 'utf8');
console.log(`[build-supabase-sql] Wrote ${outFile} (${files.length} migrations, ${fs.statSync(outFile).size} bytes)`);
