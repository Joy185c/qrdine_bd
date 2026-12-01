# QRDine — External Setup Master Checklist

Generated from a full codebase audit of QRDine (Phases 1–10, Migrations `0001`–`0013`).
Status labels: **VERIFIED** (confirmed in source code), **REQUIRED**, **OPTIONAL**, **MISSING** (not yet configured in local env).

---

## 1. Complete External Services Inventory

| Service | Purpose in QRDine | Required / Optional | Account Needed | Exact Credentials / Env Vars Needed | Where to Obtain Them | When Needed |
|---|---|---|---|---|---|---|
| **Supabase / PostgreSQL** | Primary multi-tenant DB (`qrdine_app` RLS) + persistent image storage | **REQUIRED** (Production & Staging) | Supabase (or managed PostgreSQL 16+) | `DATABASE_URL`, `DATABASE_SSL`, `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_IMAGE_BUCKET` | Supabase Dashboard → Project Settings → Database & API | **Before Staging** |
| **App Hosting (Node.js / Vercel / Docker)** | Runs Next.js 16 server, SSR, APIs, and `realtimeBus` SSE | **REQUIRED** | Hosting account (Docker VPS / Railway / Render / Vercel*) | `NODE_ENV`, `NEXT_PUBLIC_APP_URL`, `AUTH_JWT_SECRET`, `QR_SIGNING_SECRET`, `ORDER_TOKEN_SECRET` | Generated locally (`openssl rand -hex 32`) & Hosting dashboard | **Before Staging** |
| **Domain & DNS + HTTPS** | Public URL for QR codes, SSLCommerz callbacks, and secure cookies | **REQUIRED** (Production; optional subdomain for Staging) | Domain registrar + DNS (e.g. Cloudflare / Namecheap) | `NEXT_PUBLIC_APP_URL` (`https://...`), DNS `A`/`CNAME` records, TLS cert | Registrar / Hosting SSL auto-provisioning | **Before Production** (HTTPS subdomain recommended for Staging) |
| **Transactional Email (Resend or SMTP)** | Password resets, verification emails, support replies, order alerts | **REQUIRED** (Production; optional/recommended Staging) | Resend account OR SMTP provider (Gmail App Password / Brevo / Postmark) | `EMAIL_FROM` + (`RESEND_API_KEY` OR `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`) | Resend Dashboard → API Keys (or SMTP provider settings) | **Before Production** |
| **SSLCommerz** | Bangladesh online payments (bKash, Nagad, cards) + IPN webhook verification | **REQUIRED** for live online payments | SSLCommerz Sandbox (Staging) & Live Merchant (Production) | `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_SANDBOX` | SSLCommerz Sandbox signup / Merchant Portal | **Sandbox for Staging; Live before Production** |
| **Backup Storage** | Automated PostgreSQL snapshots & restore drills (`scripts/backup-db.ts`) | **REQUIRED** (Production) | Supabase Pro PITR or S3/object storage / cron runner | `DATABASE_URL`, `BACKUP_RETENTION_COUNT`, `RESTORE_TEST_DATABASE_URL` | Supabase Dashboard → Database → Backups | **Before Production** |
| **Redis / Upstash** | Shared rate limiting (`src/lib/security.ts`) & SSE pub/sub if scaling to multiple instances | **OPTIONAL** (Required only for multi-instance / serverless) | Upstash / Redis (not yet wired in `src/` code) | *Not yet referenced in code* (currently in-memory `Map` + `EventEmitter`) | Upstash Console (only if deploying multi-instance) | **Before Multi-Instance Production** |
| **SMS Gateway (SSL Wireless / Twilio)** | SMS alerts | **OPTIONAL** (Not wired in `src/` code yet) | SSL Wireless or Twilio | `SMS_PROVIDER_API_KEY` (listed in `.env.example` only; `platform_integrations` marks `unverified`) | Provider portal (requires future adapter implementation) | **Future / Post-Launch** |
| **External Monitoring / SIEM / Error Tracking** | Uptime, error tracking, log shipping | **OPTIONAL / Recommended** | Sentry / BetterStack / Datadog | *Not yet wired in code* (`SecurityCenterTab` reports `"External Monitoring Not Configured"`) | Provider dashboard | **Before/At Production Launch** |

> **\*Hosting Architecture Note (VERIFIED):** `src/lib/security.ts` (`__qrdineRateBuckets`) and `src/lib/realtime/bus.ts` (`__qrdineRealtimeBus` SSE) are **in-memory single-process** implementations. A single persistent Node.js container (`Dockerfile` / `docker-compose.prod.yml`, Railway, Render, Fly.io, or VPS) supports both SSE realtime KDS/order updates and rate limiting out of the box. Serverless multi-instance hosting (e.g. standard Vercel functions) will not share SSE events or rate-limit buckets across cold/parallel instances without external Redis/Pusher/Ably.

---

## 2. Setup Checklist by Stage

### A. Must Collect Before Staging Deployment
- [ ] **Supabase Project (Staging):** Create project in Singapore (`ap-southeast-1`) and collect `DATABASE_URL` (Session Pooler URI), `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] **Schema Applied:** Run `supabase/qrdine_supabase_full.sql` (13 migrations, 91 tables, `qrdine_app` role, `menu-images` bucket) in Supabase SQL Editor.
- [ ] **Cryptographic Secrets:** Generate 3 distinct 32+ byte random hex strings for `AUTH_JWT_SECRET`, `QR_SIGNING_SECRET`, `ORDER_TOKEN_SECRET`.
- [ ] **Bootstrap Super Admin:** Choose `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` (12+ chars) and set `SEED_DEMO_DATA=false` (or `true` only on isolated staging).
- [ ] **Staging URL:** Set `NEXT_PUBLIC_APP_URL` to your staging HTTPS URL (e.g. `https://staging.yourdomain.com`).
- [ ] **Hosting Target:** Provision single-instance Node.js host (Docker/Railway/Render/VPS) or Vercel (acknowledging SSE limitation).
- [ ] **SSLCommerz Sandbox:** Register sandbox credentials (`SSLCOMMERZ_SANDBOX=true`) or test with built-in `/checkout/sandbox-gateway` simulator.

### B. Must Configure Before Production Launch
- [ ] **Separate Production Supabase Project:** Dedicated production DB (`DATABASE_URL`), never shared with staging.
- [ ] **Fresh Production Secrets:** New 32+ char `AUTH_JWT_SECRET`, `QR_SIGNING_SECRET`, `ORDER_TOKEN_SECRET` (different from staging).
- [ ] **Production Domain & HTTPS:** Custom domain + DNS (`A`/`CNAME`) + valid TLS certificate + `NEXT_PUBLIC_APP_URL=https://app.yourdomain.com`.
- [ ] **Email Provider:** Verified sending domain in Resend (`RESEND_API_KEY`) or production SMTP (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`).
- [ ] **SSLCommerz Live Merchant:** Complete Bangladesh merchant KYC/onboarding, set `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_SANDBOX=false`, and register live IPN URL `https://app.yourdomain.com/api/payments/sslcommerz/webhook`.
- [ ] **Automated Backups:** Enable Supabase PITR / daily `pg_dump` backups and verify restore with `scripts/restore-verify.ts`.

### C. Optional / Future Integrations
- [ ] **Redis / Upstash:** Only needed if scaling horizontally to multiple Node instances or serverless functions.
- [ ] **SMS Provider:** `SMS_PROVIDER_API_KEY` (requires implementing an SMS transport adapter; currently not wired).
- [ ] **Google OAuth:** `users.google_sub` column exists in DB, but no Google OAuth endpoints are implemented in `src/app/api/auth/`.
- [ ] **External Monitoring / Sentry / SIEM:** Wire Sentry or log drain when ready for production observability.

### D. Manual Setup & Verification Tasks
- [ ] **Run `npm run verify:prod`** against staging environment (`NODE_ENV=production`) and confirm all checks `[PASS]`.
- [ ] **Verify `/api/health`** returns `ok: true`, `dbEngine: "postgres"`, `migrationVersion: "0013_phase8_security_center.sql"`.
- [ ] **Enroll Super Admin TOTP 2FA** via `GET /api/auth/2fa` and `POST /api/auth/2fa` (`action: "enable"`).
- [ ] **Test Email Delivery** from Super Admin → Platform Config → Email & Notifications → Send Live Test Email.
- [ ] **Verify Maintenance Mode** stays `OFF` (`maintenance_mode = false`) before opening traffic.
