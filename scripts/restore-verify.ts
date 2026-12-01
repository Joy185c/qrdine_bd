import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { PGlite } from '@electric-sql/pglite';

async function main() {
  const backupsDir = path.resolve(process.cwd(), '.data', 'backups');
  if (!fs.existsSync(backupsDir)) {
    throw new Error('No .data/backups directory found. Run `npm run db:backup` first.');
  }

  const databaseUrl = process.env.DATABASE_URL ?? '';
  if (databaseUrl) {
    const dumps = fs
      .readdirSync(backupsDir)
      .filter((f) => f.endsWith('.dump'))
      .sort()
      .reverse();
    if (dumps.length === 0) {
      throw new Error('No PostgreSQL .dump files found in .data/backups');
    }
    const latestDump = path.join(backupsDir, dumps[0]);
    console.log(`[Restore Verify] Inspecting dump archive ${latestDump}...`);
    execFileSync('pg_restore', ['--list', latestDump], { stdio: 'inherit' });

    const testUrl = process.env.RESTORE_TEST_DATABASE_URL ?? '';
    if (testUrl) {
      console.log('[Restore Verify] Restoring into isolated RESTORE_TEST_DATABASE_URL...');
      execFileSync(
        'pg_restore',
        ['--clean', '--if-exists', '--no-owner', '--dbname', testUrl, latestDump],
        { stdio: 'inherit' }
      );
      console.log('[Restore Verify] Live PostgreSQL restore succeeded.');
    } else {
      console.log(
        '[Restore Verify] TOC verified. Set RESTORE_TEST_DATABASE_URL to test full replay into an isolated database.'
      );
    }
    return;
  }

  const snapshots = fs
    .readdirSync(backupsDir)
    .filter((f) => f.startsWith('pglite-') && fs.statSync(path.join(backupsDir, f)).isDirectory())
    .sort()
    .reverse();

  if (snapshots.length === 0) {
    throw new Error('No PGlite backup snapshots found in .data/backups');
  }

  const latestSnap = path.join(backupsDir, snapshots[0]);
  const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrdine-restore-verify-'));
  console.log(`[Restore Verify] Restoring snapshot ${snapshots[0]} into isolated temp dir ${scratchDir}...`);

  try {
    fs.cpSync(latestSnap, scratchDir, { recursive: true });
    const db = new PGlite(scratchDir);
    await db.waitReady;

    const migRes = await db.query<{ filename: string }>(
      `SELECT filename FROM schema_migrations ORDER BY filename DESC LIMIT 1`
    );
    const restRes = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM restaurants`);
    const ordRes = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM orders`);
    const roleRes = await db.query<{ rolname: string }>(
      `SELECT rolname FROM pg_roles WHERE rolname = 'qrdine_app'`
    );
    await db.close();

    console.log(
      `[Restore Verify] PASS — latestMigration=${migRes.rows[0]?.filename}, restaurants=${restRes.rows[0]?.cnt}, orders=${ordRes.rows[0]?.cnt}, role=${roleRes.rows[0]?.rolname}`
    );
  } finally {
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[Restore Verify] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
