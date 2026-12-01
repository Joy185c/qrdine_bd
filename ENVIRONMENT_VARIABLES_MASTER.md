# QRDine — Environment Variables Master Reference

Every variable below was verified directly against `src/lib/env.ts`, `src/lib/db/index.ts`, `src/lib/db/seed.ts`, `src/lib/security-center.ts`, `scripts/*.ts`, and `.env.example`.

> **Security Rule:** Never commit `.env` or `.env.local`. Never prefix server-only secrets (`DATABASE_URL`, `AUTH_JWT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `SSLCOMMERZ_STORE_PASSWORD`, `RESEND_API_KEY`, `SMTP_PASS`) with `NEXT_PUBLIC_`.

---

## 1. Actively Used Variables (Verified in Source Code)

| Variable Name | Environments | Visibility | Required / Optional | Source File(s) | Purpose | Current Local Status |
|---|---|---|---|---|---|---|
| `NODE_ENV` | Local / Staging / Prod | Server | **Required** | `env.ts`, `db/index.ts`, `seed.ts` | Switches dev fallbacks vs strict prod enforcement (`production`) | Set by Next/Node (`development` locally) |
| `NEXT_PUBLIC_APP_URL` | Local / Staging / Prod | **Public** | **Required** (Prod/Staging) | `env.ts`, `adapter.ts`, `verify-prod-ready.ts` | Base URL for SSLCommerz callbacks, IPN, and email links | **MISSING** in `.env.local` (defaults to `http://localhost:3000`) |
| `AUTH_JWT_SECRET` | Staging / Prod | **Secret** | **Required** (32+ chars in prod) | `env.ts`, `session.ts`, `security-center.ts` | Signs session JWT cookies; dev fallback in local dev only | **MISSING** (uses dev fallback locally) |
| `QR_SIGNING_SECRET` | Staging / Prod | **Secret** | **Required** (32+ chars in prod) | `env.ts`, `orders/route.ts` | HMAC-SHA256 for guest QR session tokens; dev fallback locally | **MISSING** (uses dev fallback locally) |
| `ORDER_TOKEN_SECRET` | Staging / Prod | **Secret** | **Required** (32+ chars in prod) | `env.ts` | Signs customer order tracking tokens; dev fallback locally | **MISSING** (uses dev fallback locally) |
| `DATABASE_URL` | Staging / Prod | **Secret** | **Required** in prod | `env.ts`, `db/index.ts`, `backup-db.ts` | PostgreSQL connection URI; unset locally uses PGlite | **MISSING** (uses local PGlite `.data/qrdine-pg`) |
| `DATABASE_SSL` | Staging / Prod | Server | **Optional** (`true` for Supabase) | `db/index.ts` | Enables TLS for `pg.Pool` when URL lacks `sslmode=require` | Optional |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | Staging / Prod | Server | **Optional** (default `true`) | `db/index.ts` | Strict TLS cert verification (`false` only for self-signed certs) | Optional |
| `DB_POOL_MAX` | Staging / Prod | Server | **Optional** (default `20`) | `db/index.ts` | Max `pg.Pool` connections per server instance | Optional |
| `PGLITE_DATA_DIR` | Local Dev | Server | **Optional** (default `.data/qrdine-pg`) | `env.ts`, `backup-db.ts` | Local embedded PostgreSQL data directory | Default active |
| `ALLOW_PGLITE_IN_PROD` | Local Prod Test | Server | **Optional** (must be `false` in prod) | `env.ts`, `db/index.ts` | Allows PGlite when `NODE_ENV=production` (unsafe for real prod) | `false` |
| `EMAIL_FROM` | Staging / Prod | Server | **Required** when email enabled | `env.ts`, `mailer.ts` | Default sender `From` header | Defaults to `QR Dine <no-reply@qrdine.app>` |
| `RESEND_API_KEY` | Staging / Prod | **Secret** | **Required** (if not using SMTP) | `env.ts`, `mailer.ts` | Resend HTTPS email delivery API key | **MISSING** |
| `SMTP_HOST` | Staging / Prod | Server | **Required** (if not using Resend) | `env.ts`, `mailer.ts` | SMTP server hostname | **MISSING** |
| `SMTP_PORT` | Staging / Prod | Server | **Optional** (default `587`) | `env.ts`, `mailer.ts` | SMTP port (`587` STARTTLS or `465` SSL) | Default `587` |
| `SMTP_SECURE` | Staging / Prod | Server | **Optional** (default `false`) | `env.ts`, `mailer.ts` | `true` for port `465` implicit TLS | Default `false` |
| `SMTP_USER` | Staging / Prod | **Secret** | **Optional** (if SMTP requires auth) | `env.ts`, `mailer.ts` | SMTP username | **MISSING** |
| `SMTP_PASS` | Staging / Prod | **Secret** | **Optional** (if SMTP requires auth) | `env.ts`, `mailer.ts` | SMTP password / app password | **MISSING** |
| `SSLCOMMERZ_STORE_ID` | Staging / Prod | **Secret** | **Required** for real gateway | `env.ts`, `adapter.ts` | SSLCommerz store identifier (sandbox or live) | **MISSING** (uses local sandbox simulator) |
| `SSLCOMMERZ_STORE_PASSWORD` | Staging / Prod | **Secret** | **Required** for real gateway | `env.ts`, `adapter.ts`, `webhook/route.ts` | SSLCommerz store password + IPN validation | **MISSING** |
| `SSLCOMMERZ_SANDBOX` | Staging / Prod | Server | **Required** (`true` staging, `false` prod) | `env.ts`, `adapter.ts` | Selects `sandbox.sslcommerz.com` vs `securepay.sslcommerz.com` | Defaults to `true` |
| `NEXT_PUBLIC_SUPABASE_URL` | Staging / Prod | **Public** | **Required** for Supabase Storage | `env.ts`, `upload/route.ts`, `logo/route.ts` | Supabase project URL (`https://<ref>.supabase.co`) | **MISSING** |
| `SUPABASE_SERVICE_ROLE_KEY` | Staging / Prod | **Secret** | **Required** for Supabase Storage | `env.ts`, `upload/route.ts`, `logo/route.ts` | Server-side Storage upload key (never expose publicly) | **MISSING** |
| `SUPABASE_IMAGE_BUCKET` | Staging / Prod | Server | **Optional** (default `menu-images`) | `env.ts`, `upload/route.ts`, `logo/route.ts` | Target Supabase Storage bucket name | Default `menu-images` |
| `SUPER_ADMIN_EMAIL` | Staging / Prod | Server | **Required** on first empty-DB boot | `seed.ts` | Initial Super Admin email created on first production seed | **MISSING** (dev seeds demo admin) |
| `SUPER_ADMIN_PASSWORD` | Staging / Prod | **Secret** | **Required** (12+ chars) on first boot | `seed.ts` | Initial Super Admin password on first production seed | **MISSING** |
| `SUPER_ADMIN_NAME` | Staging / Prod | Server | **Optional** | `seed.ts` | Display name for initial Super Admin | Default `Platform Super Admin` |
| `SEED_DEMO_DATA` | Staging / Prod | Server | **Optional** (must be `false` in prod) | `seed.ts` | If `true`, seeds demo restaurants/users in production | `false` |
| `BACKUP_RETENTION_COUNT` | Prod Ops | Server | **Optional** (default `14`) | `scripts/backup-db.ts` | Number of backup files retained by `npm run db:backup` | Default `14` |
| `RESTORE_TEST_DATABASE_URL` | Staging Ops | **Secret** | **Optional** | `scripts/restore-verify.ts` | Isolated DB URI for automated restore drill script | **MISSING** |

---

## 2. Variables Present in `.env.example` Only (Not Yet Wired in `src/`)

| Variable Name | Status in Codebase | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | In `.env.example` only | Direct Supabase client SDK is not used (`pg` + server-side `SUPABASE_SERVICE_ROLE_KEY` are used instead). |
| `LOG_LEVEL` | In `.env.example` only | Standard `console.info` / `console.error` used currently. |
| `SMS_PROVIDER_API_KEY` | In `.env.example` only | SMS gateway adapter is not yet implemented (`platform_integrations.sms_gateway` reports `unverified`). |
| `WHATSAPP_API_TOKEN` | In `.env.example` only | Future integration placeholder. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | In `.env.example` only | Future Web Push notification placeholder. |

---

## 3. Generating Strong Production Secrets

Run in any terminal (never reuse the same value across keys or between staging and production):
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Generate 3 separate values for `AUTH_JWT_SECRET`, `QR_SIGNING_SECRET`, and `ORDER_TOKEN_SECRET`.
