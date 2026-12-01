# QR Dine — Build Progress Tracker

Last Updated: 2026-12-01

## Completed Features — Phase 1 (Core MVP)
- [x] **Module 1:** Project setup, TypeScript, Tailwind CSS v4 (`@tailwindcss/postcss` + `postcss.config.mjs`), environment config (`.env.local` & `.env.example`), PGlite & PostgreSQL dual DB engine.
- [x] **Module 2 & 3:** PostgreSQL database schema & migrations (`0001`–`0005`) with strict Row-Level Security (`FORCE ROW LEVEL SECURITY`) and tenant isolation via `withTenantContext()`.
- [x] **Module 4:** Auth (JWT sessions, bcrypt, TOTP 2FA, session revocation) and 24-permission RBAC across 7 roles.
- [x] **Module 5 & 6:** Super Admin console (`/super-admin`) with tenant creation, approval/suspension, plans & platform audit log; restaurant onboarding (`/register`).
- [x] **Module 7 & 8:** Restaurant Admin Dashboard (`/admin`) with operational status controls, menu categories, items, variants, addons, sold-out toggles, and curated food image suggestions.
- [x] **Module 9 & 10:** Table & Counter QR generation (`/q/[code]` resolver, QR preview & rotation in `/admin`) and HttpOnly guest sessions.
- [x] **Module 11, 12, 13:** Customer Menu & Cart (`/r/[slug]`), server-side pricing/idempotency/coupon/stock engine, sequential order tokens, live order tracking (`/track/[token]`) with SSE + polling fallback + customer ping/cancel.
- [x] **Module 14 & 15:** Kitchen Display System (`/kds`) with station filters, item-level ready toggles, ticket status transitions, ETA updates, rush priority, and live ping acknowledgment + notifications.
- [x] **Module 16 & 17:** Staff POS ticket builder (`/admin` POS tab), Cash verification, Refund request/approval, Daily Drawer Closing & Locking, SSLCommerz server-side webhook + sandbox checkout simulator (`/checkout/sandbox-gateway`).
- [x] **Module 18–22:** Tables & service requests, Subscription plan entitlements & switching, Promo coupons & Loyalty config, Sales/Profit Analytics & CSV export, Inventory & expenses, Staff roster, Customer feedback & complaints, Registered Customer order history (`/customer/orders`).
- [x] **Module 23:** Initial security hardening & live Next.js server.

## Completed Features — Phase 2 (Production Hardening & Real-World Readiness)
- [x] **Database & PostgreSQL Hardening (`0006_phase2_hardening.sql`, `src/lib/db/index.ts`, `src/lib/db/run-migrate.ts`):**
  - Granted sequences and function execution permissions to `qrdine_app` for real PostgreSQL RLS compatibility.
  - Enabled & forced RLS on `payment_webhook_events`.
  - Added `email_verified_at` on `users`, created `password_reset_tokens` table, and added high-scale composite indexes (`idx_orders_rest_created`, `idx_orders_rest_bdate_status`, `idx_payment_ledger_rest_bdate`, `idx_menu_items_published`, `idx_audit_logs_created`, `idx_order_items_order_id`, `idx_loyalty_tx_order`).
  - Added production SSL/pool config (`DATABASE_SSL`, `DATABASE_SSL_REJECT_UNAUTHORIZED`, `DB_POOL_MAX`), pool error handler, and `npm run migrate` CLI script.
- [x] **Security & CSRF (`src/proxy.ts`, `src/lib/security.ts`, `src/lib/auth/session.ts`):**
  - Same-origin CSRF origin & `Sec-Fetch-Site` validation on mutating `/api/*` routes (exempting SSLCommerz webhook/callback) + security response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).
  - Sliding-window rate limiting wired into `/api/auth/login` (IP, email, and 2FA code attempts), `/api/auth/register`, `/api/auth/2fa`, `/api/auth/forgot-password`, `/api/auth/reset-password`, `/api/public/orders`, and `/api/public/orders/[token]`.
  - Password strength validation (`validatePasswordStrength`) on registration & password reset, and `sanitizeImageUrl` (`/` relative or `https://` only) on menu item create/update.
  - Hardened `requireTenantAuth` to block access when a restaurant's `onboarding_status` is `suspended` or `rejected`, normalized IP extraction, truncated stored UA strings, and gated secure cookie flag on HTTPS `NEXT_PUBLIC_APP_URL`.
- [x] **Password Reset Flow (`/forgot-password`, `/reset-password`, `/api/auth/forgot-password`, `/api/auth/reset-password`):**
  - Anti-enumeration forgot-password endpoint, HMAC-hashed single-use expiring tokens, password reset with session revocation across `user_sessions`, and UI forms linked from `/login`.
- [x] **Order Engine & SaaS Entitlements (`src/lib/entitlements.ts`, `src/lib/orders/engine.ts`):**
  - Enforced real-time subscription expiry (`current_period_end` & `grace_ends_at`, respecting `is_comp`) and `assertMonthlyOrderLimit()` during `placeOrderInTenant()`.
- [x] **Scale, Pagination & Observability:**
  - Added `page`/`limit`/`pagination` metadata on `/api/super-admin/overview`, `/api/super-admin/audit`, and `/api/public/customer/orders`, plus safe PostgreSQL interval expressions (`make_interval`) on `/api/restaurant/analytics`.
  - Expanded `GET /api/health` with `dbEngine`, `migrationVersion`, `latencyMs`, and `uptimeSeconds`.
  - Documented production setup, PostgreSQL RLS role configuration, backup/restore drills, and rollback in `DEPLOYMENT.md` and `.env.example`.

## Current Feature
- Phase 2 Production Hardening complete; running final build/test/dev server verification.

## Remaining Features
- External email/SMS provider integration (SMTP/Resend/SMS keys in `.env.local` for production password reset & alert delivery).

## Known Bugs
- None blocking. Note: if running locally against PGlite while Chrome still had an older unstyled tab cached, perform a hard refresh (`Ctrl+Shift+R`) after CSS updates.

## Completed Features — Phase 3 (Live Launch, Supabase Readiness & Pilot Onboarding)
- [x] **Supabase & Production PostgreSQL Readiness (`0008_supabase_hardening.sql`, `supabase/qrdine_supabase_full.sql`, `scripts/build-supabase-sql.ts`, `scripts/verify-full-sql.ts`):**
  - Generated single consolidated idempotent SQL file (`supabase/qrdine_supabase_full.sql`, 8 migrations, 78 tables, 100% RLS enabled) verified on fresh DB + idempotent re-run (`npm run db:verify-sql`).
  - Locked `anon`/`authenticated` Supabase API roles out of all `public` tables/functions, granted `qrdine_app` safely, and added `menu-images` Storage bucket provisioning.
  - Added production PGlite guard in `src/lib/db/index.ts` + `AsyncLocalStorage` re-entrant PGlite transaction fix + production super-admin env bootstrap in `src/lib/db/seed.ts`.
- [x] **Real Email System & Verification (`0007_phase3_launch.sql`, `src/lib/email/mailer.ts`, `/verify-email`):**
  - Resend HTTPS API + SMTP (`nodemailer`) support with XSS-safe HTML templates and `email_delivery_logs` persistence.
  - Wired into password reset, email verification, restaurant approval, subscription updates, and order-ready notifications.
- [x] **Live SSLCommerz & Payment Hardening (`src/lib/payments/adapter.ts`, `src/app/api/payments/sslcommerz/webhook/route.ts`):**
  - MD5 `verify_sign`/`verify_key` check, server-to-server `validationserverAPI.php` amount/currency validation, `FAILED`/`CANCELLED` recording, paid-order downgrade guard, and live-mode sandbox lock.
- [x] **Pilot Onboarding, Photo Upload, Printable QRs & Receipts (`PosMenuTab.tsx`, `TablesPaymentsTab.tsx`, `OpsAnalyticsTab.tsx`, `/api/restaurant/upload`):**
  - Magic-byte validated image upload (Supabase Storage in prod or `.data/uploads` locally), printable QR standee cards, thermal receipt printing, staff invite form, and branding/tax settings UI.
- [x] **Monitoring, Backup/Restore & Container Infra (`Dockerfile`, `docker-compose.prod.yml`, `PRODUCTION_RUNBOOK.md`, `PHASE3_LAUNCH_CHECKLIST.md`):**
  - Expanded `/api/health` and Super Admin **System Monitoring** tab (`/super-admin`).
  - Added & verified `npm run db:backup`, `npm run db:restore-verify`, and `npm run verify:prod`.

- [x] **Phase 3 — Tenant / Restaurant Management (`0009_tenant_branches.sql`, `/api/super-admin/restaurants/[id]`, `/api/restaurant/branches`, `TenantDetailModal.tsx`):**
  - Added `restaurant_branches` table with strict `FORCE ROW LEVEL SECURITY`, auto-seeded `MAIN` branch on provisioning/signup, and `assertBranchLimit()` plan enforcement.
  - Added complete Super Admin tenant detail API & modal (`TenantDetailModal.tsx`): owner account info & unlock, restaurant data overview, live usage vs plan limits, plan assignment, complimentary days, staff roster, branch management, and tenant profile/tax/payment settings editor, plus search & status filter on `/super-admin`.
  - Added Restaurant Admin **Branches** management UI in `OpsAnalyticsTab.tsx`.
- [x] **Phase 4 — Subscription & Plan Management (`/api/super-admin/plans`, `/api/super-admin/subscriptions`, `PlansSubscriptionsTab.tsx`, `/api/restaurant/subscription`):**
  - Full Super Admin plan editor (pricing, limits including `maxBranches`, trial days, status), new plan creator, and platform coupon creator/toggle.
  - Platform subscriptions & billing console (`PlansSubscriptionsTab.tsx`) with MRR/ARR KPIs, lifecycle sweep (`trial`/`active` -> 3d `grace` -> `expired`), renew, grace, cancel, reactivate, coupon application, and platform invoices table.
  - Upgraded Restaurant Admin subscription panel (`OpsAnalyticsTab.tsx`) with monthly/yearly cycle, branch/order usage, renewal date, and platform promo coupon redemption.
- [x] **Phase 5 — Billing, Payments & Finance (`0010_phase5_finance.sql`, `/api/super-admin/finance/*`, `FinanceBillingTab.tsx`):**
  - **Financial Overview & Reports (`/api/super-admin/finance/overview`):** Real-time DB KPIs (total revenue, collected revenue, net revenue, subscription revenue, outstanding dues, refunds, failed payments, MRR/ARR, payment success rate %), daily revenue/refund Recharts chart, plan-wise & restaurant-wise breakdowns, and CSV export (`?export=csv`).
  - **Transactions, Failed Payments & Refunds (`/api/super-admin/finance/transactions`, `/api/super-admin/finance/transactions/[id]`):** Platform-wide searchable/filterable transactions, full transaction lifecycle detail view (gateway attempts, cash verifications, refunds, ledger entries, webhook events), retry attempt logging, and atomic partial/full refund processing + pending refund approval/rejection with idempotency & audit logs.
  - **Centralized Invoices (`/api/super-admin/finance/invoices`):** Searchable/filterable invoices with line items, billing periods, manual invoice creation, `mark_paid`, `void`, and printable invoice sheet.
  - **Gateway Monitoring & Financial Reconciliation (`/api/super-admin/finance/reconciliation`):** Live SSLCommerz mode/credentials check (no secrets exposed), webhook event stream, discrepancy scanner (`needs_reconciliation`, order-status mismatches, missing ledger entries, refund mismatches), `reconciliation_runs` audit history, and safe resolution workflow.

- [x] **Phase 6 — Customer & Support Management (`0011_phase6_support_and_comms.sql`, `/api/super-admin/support/*`, `/api/restaurant/announcements`, `SupportCustomersTab.tsx`):**
  - **Customer / Owner & Cross-Tenant Staff Oversight (`/api/super-admin/support/customers`, `/api/super-admin/support/staff`):** Searchable/filterable owner/customer directory and cross-tenant staff directory (filterable by restaurant, role, status) without exposing sensitive credentials (`password_hash`, `totp_secret`, `recovery_codes_hash`), plus account activation/deactivation with session revocation, unlock, and time-limited `support_access_grants`.
  - **Support Tickets, Customer Communication & Analytics (`/api/super-admin/support/tickets`, `/api/super-admin/support/tickets/[id]`):** Central support inbox with status (`open`, `pending`, `in_progress`, `resolved`, `closed`), priority, category, assignment, strict separation between customer-visible replies and `is_internal_note`, truthful `email_delivery_status` via `sendSupportTicketReplyEmail`, and real DB support analytics.
  - **Complaints, Feedback & Platform Announcements (`/api/super-admin/support/complaints`, `/api/super-admin/support/announcements`, `/api/restaurant/announcements`):** Cross-tenant complaints/feedback oversight with escalation to `support_tickets` (`complaints.linked_ticket_id`), global or targeted restaurant announcements, and Restaurant Admin acknowledgment banner (`announcement_reads`).

- [x] **Phase 7 — Platform Configuration & Control (`0012_phase7_platform_config.sql`, `/api/super-admin/config/*`, `PlatformConfigTab.tsx`):**
  - **General Settings, Logo & Defaults/Limits (`/api/super-admin/config/settings`, `/api/super-admin/config/logo`):** Validated platform identity, localization, upload logo (Supabase Storage or local `.data/uploads/00000000-0000-0000-0000-000000000000/`), reset-to-defaults, and numeric boundary defaults that never override active subscription entitlements.
  - **Feature Controls (`/api/super-admin/config/features`):** 12 platform module flags with critical-module protection, dependency conflict enforcement, and runtime checks in `/api/public/orders` and `/api/restaurant/kds`.
  - **Integrations & Notifications (`/api/super-admin/config/integrations`, `/api/super-admin/config/notifications/test`):** Masked environment-managed credentials for SSLCommerz, Email (`Resend`/`SMTP`), Database, Storage, and SMS; real connection checks; `mailer.ts` integration; and truthful test-email gating.
  - **Maintenance Mode & Config History (`/api/super-admin/config/maintenance`, `/api/super-admin/config/history`, `src/proxy.ts`, `/maintenance`):** Server-side proxy enforcement blocking customer routes (`/r/*`, `/q/*`, `/track/*`, `/customer/*`, `/api/public/*`) while preserving Super Admin, auth, health, and webhooks; confirmation guard; and redacted `audit_logs` history.

- [x] **Phase 8 — Security & Audit Center (`0013_phase8_security_center.sql`, `/api/super-admin/security/*`, `SecurityCenterTab.tsx`):**
  - **Security Event System & Deterministic Detection (`src/lib/security-center.ts`):** `security_events`, `security_alerts`, and `security_alert_history` with `FORCE ROW LEVEL SECURITY` (Super Admin only), secret redaction (`redactSecurityMetadata`), cooldown/deduplication rules for repeated auth failures, account lockouts, rate-limit bursts, unauthorized privileged access, and maintenance activations.
  - **Auth & Privileged Wiring (`src/app/api/auth/login/route.ts`, `src/lib/auth/session.ts`):** Server-side emission of `auth.login_failed`, `auth.account_locked`, `auth.2fa_failed`, `auth.privileged_login`, `api.rate_limited`, and `api.unauthorized_privileged_access`.
  - **Security & Audit Center UI (`SecurityCenterTab.tsx`):** 9 sub-sections (Security Overview, Security Events, Alerts & Incidents with status workflow & history, Auth Security, Privileged Access & Support Grants, Tenant Oversight, Audit Investigation with JSON export, read-only Config Review, and System Health reporting `External Monitoring Not Configured`).

- [x] **Phase 9 — Platform Analytics & Intelligence (`/api/super-admin/analytics/*`, `src/lib/platform-analytics.ts`, `PlatformAnalyticsTab.tsx`):**
  - **Aggregation & Date Engine (`src/lib/platform-analytics.ts`):** Asia/Dhaka (`+06:00`) date presets (`today`, `7d`, `30d`, `90d`, `this_month`, `prev_month`, `this_year`, `custom`), comparable previous-period deltas, integer `poisha` math, strict separation of Restaurant Customer GMV from QRDine Subscription Revenue/MRR/ARR, zero-PII customer/complaint aggregations, and formula-injection-safe CSV export (`escapeCsvCell`).
  - **Super Admin Analytics APIs (`/api/super-admin/analytics/*`):** `overview`, `growth`, `revenue`, `orders`, `customers`, `restaurants` (sortable/paginated), `operations`, and `export` (all enforcing `requireSuperAdmin()`).
  - **Platform Analytics UI (`PlatformAnalyticsTab.tsx`):** 8 sub-sections (Executive Overview, Growth & Tenants, Revenue & Subscriptions, Orders & Operations, Customer & Engagement, Restaurant Performance with Tenant Detail link, Operational Health, and Reports & Export) using Recharts.

- [x] **Phase 10 — Final Hardening, Security Audit & Release Preparation:**
  - Completed cross-phase audit across Phases 1–9, `SECURITY DEFINER` function review (`0005`, `0008`, `0012`), `.env.example` audit, `npm run verify:prod` readiness check, full DB integrity check (`91` public tables, `0` without RLS, `13` migrations), `62/62` tests passing across 11 suites, `84/84` production build routes, and cross-phase HTTP smoke tests (`200` across public, Super Admin, and Restaurant Admin endpoints/pages).

- [x] **Final Pre-Staging Cleanup:**
  - Fixed all **18** pre-existing ESLint errors (`react-hooks/set-state-in-effect` and `react-hooks/purity`) and **2** unused-variable warnings across 13 files without suppressing any rules. Full-repository `npm run lint` now exits `0` with **0 errors** (6 intentional `@next/next/no-img-element` warnings remain on dynamic QR/uploaded images).
  - Hardened `src/lib/env.ts` `getOrWarnDevSecret()` to require `32+` non-placeholder characters in `NODE_ENV=production`.
  - Documented multi-instance rate limiting upgrade path and Super Admin TOTP 2FA enrollment (`/api/auth/2fa`) in `DEPLOYMENT.md`.
  - Verified `/api/auth/2fa` (`GET`), public QR menu, ordering, KDS, Restaurant Admin, and Super Admin endpoints/pages via live HTTP smoke tests (`200`).

- [x] **External Setup & Credentials Audit (Pre-Staging):**
  - Completed full codebase audit of `process.env.*`, Supabase/PostgreSQL, SSLCommerz (`adapter.ts`, `webhook/route.ts`), email (`mailer.ts`), storage (`upload/route.ts`, `logo/route.ts`), realtime (`realtime/bus.ts`), and rate limiting (`security.ts`).
  - Created `EXTERNAL_SETUP_MASTER_CHECKLIST.md`, `ENVIRONMENT_VARIABLES_MASTER.md`, `PROVIDER_SETUP_GUIDE.md`, and `STAGING_VS_PRODUCTION_MATRIX.md`.

## Tests Passed / Failed
- `npm run lint` — **0 errors**, **6 warnings** (down from 18 errors, 8 warnings).
- `npx tsc --noEmit` — passed (0 errors).
- `npm test` (`vitest run`) — **62/62** passed across 11 suites.
- `npm run db:verify-sql` — passed (91 tables, 0 tables without RLS, 13 migrations, fresh + idempotent re-run).
- `npm run build` — passed (84/84 static/dynamic pages & API routes).
- Live HTTP smoke verification (`http://localhost:3000`): `/api/health`, `/api/auth/2fa`, `/api/public/restaurants/demo-bistro/menu`, `/api/super-admin/*`, `/api/restaurant/*`, `/r/demo-bistro`, `/super-admin`, `/admin`, and `/kds` all returned HTTP `200`.

## Next Task
- Owner post-Phase-10 setup: provision production PostgreSQL/Supabase (`DATABASE_URL`), generate 32+ char secrets, configure domain/HTTPS (`NEXT_PUBLIC_APP_URL`), Resend/SMTP, SMS, live SSLCommerz credentials & IPN webhook, and external monitoring/backups per `DEPLOYMENT.md`.
