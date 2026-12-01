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

## Tests Passed / Failed
- `npx tsc --noEmit` — passed (0 errors).
- `npm test` (`vitest run`) — **49/49** passed across 8 suites (`security.test.ts`: 18, `rls-and-orders.test.ts`: 7, `payments.test.ts`: 4, `e2e-pilot-flows.test.ts`: 6, `tenant-management.test.ts`: 3, `subscriptions-plans.test.ts`: 3, `finance-billing.test.ts`: 3, `support-comms.test.ts`: 5).
- `npm run db:build-sql` & `npm run db:verify-sql` — passed (85 tables, 0 tables without RLS, 11 migrations, fresh + idempotent re-run).
- `npx eslint` on all Phase 6 files — passed (0 errors, 0 warnings).
- `npm run build` — passed (61/61 static/dynamic pages & API routes).
- Live HTTP verification (`http://localhost:3000`): `/api/health` (`0011_phase6_support_and_comms.sql`), Super Admin `/api/super-admin/support/*` flows, Restaurant `/api/restaurant/announcements`, `403` Super Admin authorization block for owner accounts, and `/super-admin` & `/admin` HTTP `200`.

## Next Task
- Configure production PostgreSQL (`DATABASE_URL`), strong 32+ char secrets, and live SSLCommerz credentials per `DEPLOYMENT.md` before deploying.
