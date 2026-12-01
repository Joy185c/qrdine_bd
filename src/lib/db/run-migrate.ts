import { runMigrations } from './migrate';
import { ensureSeeded } from './seed';

async function main() {
  const applied = await runMigrations();
  console.log('[QR Dine Migrate] Newly applied migrations:', applied.length > 0 ? applied.join(', ') : 'none (up to date)');

  if (process.argv.includes('--seed')) {
    await ensureSeeded();
    console.log('[QR Dine Migrate] Demo seed ensured.');
  }
}

main()
  .then(() => {
    // Small delay avoids a libuv teardown assertion on Windows when exiting right after PGlite work.
    process.exitCode = 0;
    setTimeout(() => process.exit(0), 250);
  })
  .catch((err) => {
    console.error('[QR Dine Migrate] Failed:', err);
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 250);
  });
