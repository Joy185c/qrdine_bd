import fs from 'fs';
import path from 'path';
import { AsyncLocalStorage } from 'async_hooks';
import { Pool, type PoolClient } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { env } from '@/lib/env';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

declare global {
  var __qrdinePgPool: Pool | undefined;
  var __qrdinePglite: PGlite | undefined;
  var __qrdineBootstrapped: Promise<void> | undefined;
}

function getPgPool(): Pool | null {
  if (!env.databaseUrl) return null;
  if (!global.__qrdinePgPool) {
    const requiresSsl =
      env.databaseUrl.includes('sslmode=require') || process.env.DATABASE_SSL === 'true';
    const pool = new Pool({
      connectionString: env.databaseUrl,
      max: Number(process.env.DB_POOL_MAX ?? 20),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      ssl: requiresSsl ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined,
    });
    pool.on('error', (err) => {
      console.error('[DB Pool Error]', err.message);
    });
    global.__qrdinePgPool = pool;
  }
  return global.__qrdinePgPool;
}

async function getPglite(): Promise<PGlite> {
  if (
    env.nodeEnv === 'production' &&
    !env.allowEmbeddedDbInProd &&
    process.env.NEXT_PHASE !== 'phase-production-build'
  ) {
    throw new Error(
      'DATABASE_URL is required in production. Embedded PGlite is disabled unless ALLOW_PGLITE_IN_PROD=true is explicitly set.'
    );
  }
  if (!global.__qrdinePglite) {
    const dataDir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.pgliteDataDir);
    fs.mkdirSync(dataDir, { recursive: true });
    const instance = new PGlite(dataDir);
    await instance.waitReady;
    global.__qrdinePglite = instance;
  }
  return global.__qrdinePglite;
}

export function getDbEngineName(): 'postgres' | 'pglite' {
  return env.databaseUrl ? 'postgres' : 'pglite';
}

export function isProductionDatabaseConfigured(): boolean {
  return Boolean(env.databaseUrl);
}

// Mutex for PGlite transactions since PGlite runs on a single connection
let pgliteTxQueue: Promise<unknown> = Promise.resolve();

// Tracks the transaction currently running on the (single) PGlite connection so that
// nested rawQuery()/withTenantContext() calls made inside it reuse the same connection
// instead of queueing behind themselves (which would deadlock the dev server).
const pgliteTxStore = new AsyncLocalStorage<DbExecutor>();

function serializePglite<T>(fn: () => Promise<T>): Promise<T> {
  const run = pgliteTxQueue.then(fn, fn);
  pgliteTxQueue = run.catch(() => {});
  return run;
}

export async function rawQuery<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  const pool = getPgPool();
  if (pool) {
    const res = await pool.query(sql, params);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
  }
  const activeTx = pgliteTxStore.getStore();
  if (activeTx) return activeTx.query<T>(sql, params);
  return serializePglite(async () => {
    const db = await getPglite();
    const res = await db.query<T>(sql, params);
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  });
}

export async function rawExec(sql: string): Promise<void> {
  const pool = getPgPool();
  if (pool) {
    await pool.query(sql);
    return;
  }
  return serializePglite(async () => {
    const db = await getPglite();
    await db.exec(sql);
  });
}

export async function runInTransaction<T>(fn: (db: DbExecutor) => Promise<T>): Promise<T> {
  const pool = getPgPool();
  if (pool) {
    const client: PoolClient = await pool.connect();
    try {
      await client.query('BEGIN');
      const executor: DbExecutor = {
        async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const res = await client.query(sql, params);
          return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
        },
      };
      const result = await fn(executor);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const activeTx = pgliteTxStore.getStore();
  if (activeTx) {
    // Nested call inside an open PGlite transaction: reuse it (no new BEGIN, no queue wait).
    return fn(activeTx);
  }

  return serializePglite(async () => {
    const db = await getPglite();
    await db.exec('BEGIN');
    try {
      const executor: DbExecutor = {
        async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const res = await db.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
        },
      };
      const result = await pgliteTxStore.run(executor, () => fn(executor));
      await db.exec('COMMIT');
      return result;
    } catch (err) {
      await db.exec('ROLLBACK').catch(() => {});
      throw err;
    }
  });
}

export async function withTenantContextNoBootstrap<T>(
  restaurantId: string,
  fn: (db: DbExecutor) => Promise<T>
): Promise<T> {
  if (!restaurantId) {
    throw new Error('withTenantContext requires a non-empty restaurantId');
  }
  return runInTransaction(async (db) => {
    await db.query(`SET LOCAL ROLE qrdine_app`);
    await db.query(`SELECT set_config('app.is_super_admin', 'false', true)`);
    await db.query(`SELECT set_config('app.current_restaurant_id', $1, true)`, [restaurantId]);
    return fn(db);
  });
}

export async function withPlatformContextNoBootstrap<T>(
  fn: (db: DbExecutor) => Promise<T>
): Promise<T> {
  return runInTransaction(async (db) => {
    await db.query(`SET LOCAL ROLE qrdine_app`);
    await db.query(`SELECT set_config('app.is_super_admin', 'true', true)`);
    await db.query(`SELECT set_config('app.current_restaurant_id', '', true)`);
    return fn(db);
  });
}

/**
 * Execute queries strictly scoped to a single restaurant tenant inside a PostgreSQL transaction.
 * Switches role to `qrdine_app` (NOBYPASSRLS) and sets `app.current_restaurant_id` transaction-locally,
 * ensuring PostgreSQL Row-Level Security enforces tenant isolation at the database engine level.
 */
export async function withTenantContext<T>(
  restaurantId: string,
  fn: (db: DbExecutor) => Promise<T>
): Promise<T> {
  await ensureBootstrapped();
  return withTenantContextNoBootstrap(restaurantId, fn);
}

/**
 * Execute queries as Platform Super Admin inside a transaction.
 * Only call after verifying `session.isSuperAdmin === true` server-side!
 */
export async function withPlatformContext<T>(
  fn: (db: DbExecutor) => Promise<T>
): Promise<T> {
  await ensureBootstrapped();
  return withPlatformContextNoBootstrap(fn);
}

/**
 * Execute public/auth lookups (e.g., login, restaurant slug resolution, QR lookup)
 * inside a transaction with `qrdine_app` role and no tenant context.
 */
export async function withPublicContext<T>(
  fn: (db: DbExecutor) => Promise<T>
): Promise<T> {
  await ensureBootstrapped();
  return runInTransaction(async (db) => {
    await db.query(`SET LOCAL ROLE qrdine_app`);
    await db.query(`SELECT set_config('app.is_super_admin', 'false', true)`);
    await db.query(`SELECT set_config('app.current_restaurant_id', '', true)`);
    return fn(db);
  });
}

export async function ensureBootstrapped(): Promise<void> {
  if (!global.__qrdineBootstrapped) {
    global.__qrdineBootstrapped = (async () => {
      const { runMigrations } = await import('@/lib/db/migrate');
      const { ensureSeeded } = await import('@/lib/db/seed');
      await runMigrations();
      await ensureSeeded();
    })();
  }
  return global.__qrdineBootstrapped;
}
