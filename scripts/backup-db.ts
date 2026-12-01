import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const RETENTION_COUNT = Number(process.env.BACKUP_RETENTION_COUNT ?? 14);

function timestampSlug() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function pruneOldBackups(backupsDir: string) {
  const entries = fs
    .readdirSync(backupsDir)
    .map((name) => ({
      name,
      full: path.join(backupsDir, name),
      mtime: fs.statSync(path.join(backupsDir, name)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  for (const old of entries.slice(RETENTION_COUNT)) {
    fs.rmSync(old.full, { recursive: true, force: true });
    console.log(`[Backup Retention] Removed expired backup: ${old.name}`);
  }
}

async function main() {
  const backupsDir = path.resolve(process.cwd(), '.data', 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  const stamp = timestampSlug();

  const databaseUrl = process.env.DATABASE_URL ?? '';
  if (databaseUrl) {
    const outFile = path.join(backupsDir, `qrdine-pg-${stamp}.dump`);
    console.log(`[Backup] Running pg_dump to ${outFile}...`);
    execFileSync('pg_dump', ['--format=custom', '--no-owner', '--file', outFile, databaseUrl], {
      stdio: 'inherit',
    });
    fs.writeFileSync(
      `${outFile}.meta.json`,
      JSON.stringify({ engine: 'postgres', createdAt: new Date().toISOString(), file: path.basename(outFile) }, null, 2)
    );
    console.log(`[Backup] PostgreSQL dump created: ${outFile}`);
  } else {
    const pgliteDir = path.resolve(process.cwd(), process.env.PGLITE_DATA_DIR ?? '.data/qrdine-pg');
    if (!fs.existsSync(pgliteDir)) {
      throw new Error(`PGlite directory not found at ${pgliteDir}`);
    }
    const destDir = path.join(backupsDir, `pglite-${stamp}`);
    fs.cpSync(pgliteDir, destDir, { recursive: true });
    fs.writeFileSync(
      path.join(destDir, 'backup.meta.json'),
      JSON.stringify({ engine: 'pglite', createdAt: new Date().toISOString(), source: pgliteDir }, null, 2)
    );
    console.log(`[Backup] PGlite snapshot created: ${destDir}`);
  }

  pruneOldBackups(backupsDir);
}

main().catch((err) => {
  console.error('[Backup] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
