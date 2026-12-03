# QRDine Build Progress

## Completed Phases
- [x] **Phases 1–9** — Core Tenancy, Auth/RBAC, Menu/QR, Orders/KDS, Payments/Finance, Subscriptions, Support/Comms, Platform Config, Security Center, Analytics (`0001`–`0013`).
- [x] **Phase 10 — Complete Email Center, Transactional Email, Premium Subscription & BYOP** (`0014_email_center.sql`, `0015_email_rls_hardening.sql`).
- [x] **Phase 11 — Customer Identity, Account, Verified Customer & Profile System** (`0016_customer_identity_profiles.sql`).
- [x] **Phase 12 — Customer CRM, Loyalty & Rewards System** (`0017_crm_loyalty_rewards.sql`).
- [x] **Phase 13 — Platform-Wide Integration, Security & Production Readiness Audit** (`0018_phase13_security_hardening.sql`)
  - Pinned `SET search_path = public, pg_temp` on all 4 `SECURITY DEFINER` resolver functions (`resolve_qr_context`, `get_user_memberships_for_auth`, `resolve_order_access_token`, `resolve_guest_session_token`).
  - Verified 100% of `/api/restaurant/**` and `/api/super-admin/**` routes enforce `requireTenantAuth` or `requireSuperAdmin`.
  - **Production Blockers / External Dependencies:**
    1. Managed PostgreSQL (`DATABASE_URL`) required in production (`ALLOW_PGLITE_IN_PROD` is for local/preview only).
    2. Live Resend credentials (`RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`), `EMAIL_CREDENTIALS_KEY`, `EMAIL_WORKER_CRON_SECRET`, and DNS (`SPF`/`DKIM`/`DMARC`) for `notify.qrdine.com`.
    3. Live SSLCommerz credentials (`SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_SANDBOX=false`).
    4. Supabase Storage (`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) for cloud image uploads.
    5. Redis / external rate-limit + pub/sub store required before scaling beyond a single Node.js instance (`rate limiter` and `realtimeBus` are currently in-memory).
