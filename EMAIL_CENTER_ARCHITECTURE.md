# QRDine Email Center Architecture

## Overview
QRDine Email Center provides a multi-tenant, database-backed email system with three service tiers:
1. **Standard (Free QRDine Managed):** Uses central QRDine Resend infrastructure (`notify.qrdine.com`, `{Shop Name} via QRDine <orders@notify.qrdine.com>`). Supports Payment Confirmation and Seat Booking Confirmation only.
2. **Premium (QRDine Managed):** Higher configurable quotas, marketing campaigns, custom domain/sender support, and priority queue.
3. **Premium (Shop-Owned Provider / BYOP):** Restaurants connect their own Resend API key or SMTP credentials, encrypted at rest with AES-256-GCM (`src/lib/email/providers/crypto.ts`), isolated from QRDine's central quota.

## Core Modules
- **Database Migration:** `supabase/migrations/0014_email_center.sql`
  - Tables: `platform_email_config`, `email_subscription_plans`, `tenant_email_settings`, `tenant_email_subscriptions`, `tenant_email_providers`, `email_domain_records`, `email_templates`, `email_suppressions`, `email_marketing_campaigns`, `email_jobs`, `email_usage_ledger`, plus additive columns on `email_delivery_logs`.
  - All tenant-owned tables enforce PostgreSQL `RLS` and `FORCE ROW LEVEL SECURITY` using `app_current_restaurant_id()` and `app_is_super_admin()`.
- **Provider Abstraction:** `src/lib/email/providers/` (`types.ts`, `crypto.ts`, `resend.ts`, `smtp.ts`, `mock.ts`, `registry.ts`)
- **Rules Engine:** `src/lib/email/rules.ts` — enforces strict scope (only `payment.succeeded`, `seat_booking.confirmed`, and `marketing.campaign`) and customer eligibility (registered, active, `email_verified_at IS NOT NULL`).
- **Durable Queue & Worker:** `src/lib/email/queue.ts` & `src/app/api/internal/email-worker/route.ts` — PostgreSQL-backed `email_jobs` with priority (`1` transactional, `50` marketing), idempotency keys, exponential backoff retries, `quota_deferred` state, and `dead_letter` handling.
- **Quota Engine:** `src/lib/email/quota.ts` — atomic `email_usage_ledger` accounting separating `central` vs `shop_owned` and `transactional` vs `marketing`.
- **Templates:** `src/lib/email/templates.ts` — responsive HTML and plain-text templates with HTML escaping and shop branding.
- **Webhooks & Unsubscribe:** `src/app/api/webhooks/email/resend/route.ts` (Svix HMAC-SHA256 verification) and `src/app/api/public/email/unsubscribe/route.ts` (HMAC-signed token).
