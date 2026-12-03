# Email Security & Tenant Isolation Audit

## Implemented Security Controls
1. **PostgreSQL Row-Level Security (`RLS` + `FORCE RLS`):**
   - Applied in `supabase/migrations/0014_email_center.sql` across `tenant_email_settings`, `tenant_email_subscriptions`, `tenant_email_providers`, `email_marketing_campaigns`, `email_jobs`, `email_domain_records`, `email_templates`, `email_suppressions`, and `email_usage_ledger`.
   - Verified in `tests/email-center.test.ts` (`enforces PostgreSQL RLS cross-tenant isolation on email tables`).
2. **Credential Encryption at Rest:**
   - Shop-owned Resend API keys and SMTP passwords are encrypted with AES-256-GCM (`src/lib/email/providers/crypto.ts`) before DB storage (`credentials_encrypted`).
   - API GET responses return masked strings only (`credentialsMasked`); plaintext secrets are never returned to clients or logged.
3. **Strict Customer & Marketing Eligibility:**
   - Transactional emails (`payment.succeeded`, `seat_booking.confirmed`) require an active registered user with `users.email_verified_at IS NOT NULL`. Guests and unverified users are excluded (`src/lib/email/rules.ts`).
   - Marketing campaigns additionally require `customers.marketing_opt_in = TRUE` and absence from `email_suppressions`.
4. **Cryptographic Webhook & Unsubscribe Verification:**
   - `/api/webhooks/email/resend` verifies Svix HMAC-SHA256 signatures and enforces a 5-minute replay window (`verifyResendWebhookSignature`).
   - `/api/public/email/unsubscribe` validates HMAC-SHA256 tokens (`verifyUnsubscribeToken`) and immediately suppresses future promotional emails.
5. **No Unverified Paid Plan Activation:**
   - `POST /api/restaurant/email/subscription` never activates paid plans directly; it creates a pending invoice (`EML-...`) and activates only upon server-side invoice payment verification (`POST /api/super-admin/finance/invoices`).
