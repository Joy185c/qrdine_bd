import fs from 'fs';
import path from 'path';
import { rawExec, rawQuery } from '@/lib/db';

export async function runMigrations(): Promise<string[]> {
  await rawExec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const migrationsDir = path.resolve(process.cwd(), 'supabase', 'migrations');
  if (!fs.existsSync(migrationsDir)) {
    return [];
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const { rows: existing } = await rawQuery<{ filename: string }>(
    `SELECT filename FROM schema_migrations`
  );
  const appliedSet = new Set(existing.map((r) => r.filename));

  const newlyApplied: string[] = [];
  for (const file of files) {
    if (appliedSet.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await rawExec(sql);
    await rawQuery(`INSERT INTO schema_migrations (filename) VALUES ($1)`, [file]);
    newlyApplied.push(file);
  }

  return newlyApplied;
}
