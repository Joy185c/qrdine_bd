# Email Test and Acceptance Report

## Automated Test Coverage (`tests/email-center.test.ts`)
- **Credential Encryption & Masking:** AES-256-GCM roundtrip and secret masking verified.
- **PostgreSQL RLS Isolation:** Cross-tenant query of `tenant_email_providers` returns 0 rows.
- **Customer Eligibility:** Guest orders and unverified accounts (`email_verified_at IS NULL`) are excluded from transactional emails.
- **Idempotent Transactional Triggers:** `payment.succeeded` and `seat_booking.confirmed` enqueue at most once per `paymentId` / `reservationId`.
- **Unsubscribe & Suppression:** Signed unsubscribe token validation + suppression blocking verified.
- **Quota Enforcement:** Exhausted quota transitions transactional jobs to `quota_deferred` without dropping them; `shop_owned` usage is isolated from central quota.
- **Webhook Security:** Svix HMAC-SHA256 verification accepts valid signatures and rejects tampered payloads.

## Acceptance Criteria Checklist
- [x] Standard free QRDine-managed email (`{Shop Name} via QRDine <orders@notify.qrdine.com>`)
- [x] Payment confirmation & seat booking confirmation only (no excluded event emails)
- [x] Guest & unverified customer exclusion
- [x] Marketing campaigns with opt-in, preview, quota check, and unsubscribe/suppression
- [x] Premium managed & Shop-Owned Provider (Resend + SMTP) with encrypted credentials
- [x] Durable PostgreSQL `email_jobs` queue with priority, exponential backoff, DLQ, and webhook updates
- [x] Shop Admin Email UI (`/admin`) & Super Admin Email Center (`/super-admin`)
