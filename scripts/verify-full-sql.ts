import fs from 'fs';
import os from 'os';
import path from 'path';
import { PGlite } from '@electric-sql/pglite';

/**
 * Proves supabase/qrdine_supabase_full.sql runs on a FRESH PostgreSQL database and is idempotent
 * (second run must succeed too). Uses an isolated temporary PGlite instance — touches no real data.
 */
async function main() {
  const sqlFile = path.resolve(process.cwd(), 'supabase', 'qrdine_supabase_full.sql');
  if (!fs.existsSync(sqlFile)) throw new Error('Run `npm run db:build-sql` first.');
  const sql = fs.readFileSync(sqlFile, 'utf8');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrdine-sqlverify-'));
  try {
    const db = new PGlite(dir);
    await db.waitReady;

    await db.exec(sql);
    console.log('[verify-sql] Run #1 (fresh database): OK');
    await db.exec(sql);
    console.log('[verify-sql] Run #2 (idempotent re-run): OK');

    const tables = await db.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM pg_tables WHERE schemaname = 'public'`
    );
    const noRls = await db.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`
    );
    const migs = await db.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM schema_migrations`);
    const role = await db.query<{ rolname: string; rolbypassrls: boolean; rolsuper: boolean }>(
      `SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'qrdine_app'`
    );

    console.log(`[verify-sql] public tables: ${tables.rows[0].n}`);
    console.log(`[verify-sql] tables WITHOUT row level security: ${noRls.rows.length}`);
    console.log(`[verify-sql] migrations recorded: ${migs.rows[0].n}`);
    console.log(`[verify-sql] qrdine_app role: ${JSON.stringify(role.rows[0])}`);

    if (noRls.rows.length > 0) throw new Error(`Tables missing RLS: ${noRls.rows.map((r) => r.relname).join(', ')}`);
    if (!role.rows[0] || role.rows[0].rolbypassrls || role.rows[0].rolsuper) {
      throw new Error('qrdine_app must exist and must NOT bypass RLS / be superuser');
    }
    await db.close();
    console.log('[verify-sql] PASS');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[verify-sql] FAILED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
