# Email Quota and Usage Policy

## Quota Separation
- **Central vs Shop-Owned:** Usage under `provider_scope = 'shop_owned'` is recorded in `email_usage_ledger` with `provider_scope = 'shop_owned'` and **never** consumes QRDine's central daily or monthly provider quota.
- **Transactional vs Marketing:** Transactional jobs (`payment.succeeded`, `seat_booking.confirmed`) use `priority = 1` and dedicated transactional limits. Marketing jobs (`marketing.campaign`) use `priority = 50` and separate marketing limits.
- **Reserved Transactional Capacity:** On the central provider, `reserved_transactional_pct` (default `70%`) protects transactional capacity so marketing campaigns cannot exhaust central quota needed for payment or booking confirmations.

## Quota Exhaustion Behavior
- Transactional jobs are **never silently discarded** when quota is exhausted.
- `processEmailQueueBatch` transitions the job to `status = 'quota_deferred'` with `next_attempt_at` rescheduled (+15 minutes) and inserts a deduplicated warning in `platform_announcements` for the Shop Admin Notification Center.
- Super Admin can inspect deferred jobs in **Super Admin -> Email Center -> Logs** and trigger queue processing once limits are adjusted.
