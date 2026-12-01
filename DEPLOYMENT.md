# QR Dine — Production Deployment & Operations Guide

## 1. Required Environment Variables

Set these in your hosting environment (Vercel, Fly.io, AWS ECS, Railway, Docker, etc.) before starting the server. Never commit real secrets to source control.

| Variable | Required in Prod | Notes |
| --- | --- | --- |
| `NODE_ENV` | Yes | Must be `production` |
| `NEXT_PUBLIC_APP_URL` | Yes | HTTPS origin (e.g. `https://app.qrdine.com`). Controls secure cookie flags and SSLCommerz callbacks. |
| `AUTH_JWT_SECRET` | Yes | >= 32 random chars (`openssl rand -hex 32`) |
| `QR_SIGNING_SECRET` | Yes | >= 32 random chars |
| `ORDER_TOKEN_SECRET` | Yes | >= 32 random chars |
| `DATABASE_URL` | Yes | Managed PostgreSQL 15+ connection string |
| `DATABASE_SSL` | Yes | `true` for managed PostgreSQL (Supabase / RDS / Neon) |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | Recommended | `true` (set `false` only if using self-signed internal CA) |
| `DB_POOL_MAX` | Optional | Defaults to `20` per Node instance |
| `SSLCOMMERZ_STORE_ID` | For live payments | SSLCommerz merchant store ID |
| `SSLCOMMERZ_STORE_PASSWORD` | For live payments | SSLCommerz merchant password |
| `SSLCOMMERZ_SANDBOX` | Yes | `false` for live payments, `true` for sandbox testing |

---

## 2. Production PostgreSQL Setup & RLS Role

QR Dine uses Row-Level Security (`FORCE ROW LEVEL SECURITY`) with the non-superuser role `qrdine_app`.

1. Connect as a superuser / owner role during migration.
2. Run all SQL migrations in order (`supabase/migrations/0001_*.sql` through `0006_*.sql`):

```bash
npm run migrate
```

Or manually via `psql`:

```bash
for f in supabase/migrations/*.sql; do
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"
done
```

Migration `0005` creates the `qrdine_app` role (`NOLOGIN NOSUPERUSER NOBYPASSRLS`) and enforces RLS across all tenant-scoped tables. Migration `0006` grants sequence usage and function execution to `qrdine_app`, enables RLS on `payment_webhook_events`, creates `password_reset_tokens`, and adds high-scale composite indexes.

> **Important:** Ensure the DB user in `DATABASE_URL` is permitted to execute `SET LOCAL ROLE qrdine_app;` inside transactions (or is a member of `qrdine_app`).

---

## 3. Build, Test & Start Validation

```bash
npm ci
npx tsc --noEmit
npm test
npm run build
npm run start
```

---

## 4. Health Check & Monitoring

- Endpoint: `GET /api/health`
- Verifies live DB connectivity (`SELECT NOW()`), reports `dbEngine` (`postgres` or `pglite`), latest applied `migrationVersion` from `schema_migrations`, `latencyMs`, and `uptimeSeconds`.
- Returns HTTP `200` when healthy, HTTP `500` when DB connectivity fails.

---

## 5. Backups, Restore Verification & Rollback

1. **Automated Backups:** Enable continuous WAL archiving / PITR + daily logical snapshots (`pg_dump --format=custom --no-owner`) on managed PostgreSQL.
2. **Restore Drill:** Monthly, restore the latest snapshot into an isolated staging DB and run:
   - `npm run migrate`
   - `npm test` against staging `DATABASE_URL`
   - `GET /api/health` verification
3. **Deployment Rollback:**
   - Migrations `0001`–`0006` are additive (`IF NOT EXISTS`).
   - To roll back an application release cleanly, redeploy the previous container/build artifact without dropping tables or columns.
   - If a release ever requires emergency incident lock-down for a compromised tenant, set `restaurants.onboarding_status = 'suspended'` (blocks all staff API access and new orders immediately) and revoke active sessions in `user_sessions`.

---

## 6. Supabase Setup (step by step)

1. Create a project at https://supabase.com (region closest to Bangladesh, e.g. Singapore).
2. **Run the schema once:** Dashboard → SQL Editor → New query → paste the whole file
   `supabase/qrdine_supabase_full.sql` → Run. (Regenerate it any time with `npm run db:build-sql`.)
   - Verified on a fresh database AND on re-run (`npm run db:verify-sql`).
   - It creates all tables, the `qrdine_app` RLS role, tenant RLS policies, locks `anon`/`authenticated`
     (Supabase API roles) out of every table/function, and creates the public `menu-images` storage bucket.
3. Dashboard → Project Settings → Database → Connection string. Use the **Session pooler** (port 5432) or Direct
   connection URI and set `DATABASE_URL=postgresql://postgres.<ref>:<password>@<host>:5432/postgres` and `DATABASE_SSL=true`.
4. Set `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API) for photo uploads.
5. Set `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` (12+ chars). On the first boot the app seeds plans, roles,
   permissions and creates this single super admin. No demo accounts are created in production.
6. `npm run verify:prod` → `npm run build` → `npm run start`, then open `/api/health`
   (`dbEngine: "postgres"`, `migrationVersion: "0013_phase8_security_center.sql"`).

> After adding any new table later, re-run migration `0008` (it is idempotent) so RLS + API-role lockdown covers it.

---

## 7. Rate Limiting & Super Admin 2FA

- **In-Memory Rate Limiter (`src/lib/security.ts`):** Uses a process-local `Map` (`__qrdineRateBuckets`) suitable for single-instance staging/production deployments. For horizontally scaled multi-instance deployments, replace `checkRateLimit` with a shared Redis/Upstash sliding-window store or enforce rate limits at the edge/WAF layer (Cloudflare / Nginx / Vercel Firewall).
- **Super Admin TOTP 2FA (`/api/auth/2fa`):**
  1. Sign in as Super Admin (`POST /api/auth/login`).
  2. Call `GET /api/auth/2fa` to generate a TOTP secret (`otpauthUri` + recovery codes).
  3. Enroll in an authenticator app and confirm via `POST /api/auth/2fa` (`{ action: "enable", secretBase32, code, recoveryCodes }`).
  4. Subsequent logins require `totpCode` before `requireAuth()` / `requireSuperAdmin()` grants access.
