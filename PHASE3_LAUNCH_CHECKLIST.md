# QR Dine — Phase 3 Production Launch & Pilot Checklist

Last Updated: 2026-12-01

## 1. Infrastructure & Domain / HTTPS
- [x] `Dockerfile`, `.dockerignore`, and `docker-compose.prod.yml` created for reproducible production container deployment.
- [x] Production PGlite guard enforced in `src/lib/db/index.ts` (requires `DATABASE_URL` when `NODE_ENV=production` unless `ALLOW_PGLITE_IN_PROD=true`).
- [x] `npm run verify:prod` (`scripts/verify-prod-ready.ts`) preflight check added.
- [ ] Provision managed PostgreSQL 15/16 instance (Supabase / RDS / Neon / Railway) and set `DATABASE_URL`.
- [ ] Point production domain (e.g. `app.yourdomain.com`) with HTTPS/TLS termination and set `NEXT_PUBLIC_APP_URL=https://...`.
- [ ] Generate unique 32+ character secrets for `AUTH_JWT_SECRET`, `QR_SIGNING_SECRET`, `ORDER_TOKEN_SECRET`.

## 2. Database & Migrations
- [x] Migrations `0001`–`0007` implemented cleanly (`0007_phase3_launch.sql` adds `email_verification_tokens` and `email_delivery_logs` with `qrdine_app` RLS).
- [x] CLI migration command `npm run migrate` verified.
- [ ] Run `npm run migrate` against production `DATABASE_URL`.
- [ ] Configure daily automated `pg_dump` + WAL PITR backups and verify restore into staging DB (`DEPLOYMENT.md`).

## 3. Real Email Integration
- [x] Production email engine implemented in `src/lib/email/mailer.ts` supporting Resend HTTPS API (`RESEND_API_KEY`) and SMTP (`nodemailer`).
- [x] Password reset emails wired in `/api/auth/forgot-password` (never logs raw tokens in production).
- [x] Email verification flow implemented (`/api/auth/verify-email`, `/verify-email`, registration trigger).
- [x] Restaurant approval and order-ready customer notification emails wired with non-blocking delivery logging (`email_delivery_logs`).
- [ ] Set `RESEND_API_KEY` (or `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`) + `EMAIL_FROM` in production environment.

## 4. Live Payment Integration (SSLCommerz)
- [x] Live & sandbox SSLCommerz session initiation, IPN `verify_sign`/`verify_key` MD5 verification, server-to-server `validationserverAPI.php` amount/currency check, `FAILED`/`CANCELLED` recording, paid-order downgrade guard, and replay deduplication implemented.
- [x] Sandbox simulator blocked in live production mode (`NODE_ENV=production` & `SSLCOMMERZ_SANDBOX=false`).
- [ ] Configure merchant `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, and set `SSLCOMMERZ_SANDBOX=false`.
- [ ] Register production IPN URL (`https://<domain>/api/payments/sslcommerz/webhook`) in SSLCommerz merchant panel and run a ৳10 live card/MFS test + refund test.

## 5. Security & Operational Monitoring
- [x] CSRF same-origin enforcement + security headers active in `src/proxy.ts`.
- [x] Sliding-window rate limiting active on login, 2FA, register, forgot/reset/verify email, public orders, and customer pings.
- [x] Expanded `GET /api/health` and Super Admin **System Monitoring** tab (`/super-admin` + `/api/super-admin/monitoring`) tracking DB engine, migrations, email failures, webhook/reconciliation alerts, locked accounts, and live SSE subscribers.
- [ ] Wire external uptime monitor (BetterStack / UptimeRobot / CloudWatch) to `GET /api/health` (alert on non-200 or `ok !== true`).

## 6. Automated & Real-World Testing
- [x] TypeScript check (`npx tsc --noEmit`), `npm test` (Vitest unit + RLS + payments + E2E pilot flows), and `npm run build` verified.
- [ ] Run live mobile browser walkthrough on real phones (iOS Safari + Android Chrome) across 4G weak-network reconnection.

## 7. Pilot Restaurant Onboarding (First 3–10 Restaurants)
- [x] Tenant onboarding & Super Admin approval workflow (`/register`, `/super-admin`), owner/staff RBAC, menu + food image assets, table + counter QR generation, and one-click **Print QR Cards** standee sheet (`TablesPaymentsTab.tsx`) ready.
- [ ] Onboard Pilot Restaurants #1–#3, configure menus/taxes/branding, print laminated table QR standees, and train cashier + kitchen staff on `/admin` POS & `/kds`.
