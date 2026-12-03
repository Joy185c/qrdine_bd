# Premium Email Subscription Model

## Configurable Plans (`email_subscription_plans`)
Super Admin manages plans in **Super Admin -> Email Center -> Plans** (`0014_email_center.sql`):
1. `standard_free` (`standard`): Free QRDine-managed transactional emails (`notify.qrdine.com`). No marketing campaigns, custom domain, or BYOP.
2. `premium_managed` (`premium_managed`): Higher transactional limits, marketing campaigns, custom domain/sender address, priority queue. Monthly & yearly billing cycles.
3. `premium_byop` (`premium_own_provider`): Includes all Premium Managed capabilities plus Shop-Owned Provider (Resend or SMTP) integration.

## Billing & Activation Rules
- Requests to subscribe via `POST /api/restaurant/email/subscription` create an invoice (`EML-...`) in the existing `invoices` table with `status = 'pending'`.
- Paid plans are **never** activated from an unverified frontend state.
- When `POST /api/super-admin/finance/invoices` (`action: 'mark_paid'`) verifies payment on an `EML-...` invoice, it atomically inserts an active `tenant_email_subscriptions` record and updates `tenant_email_settings` (`service_mode`, `plan_id`).
- Cancelling via `POST /api/restaurant/email/subscription` (`action: 'cancel'`) marks the email subscription cancelled and reverts `service_mode` to `standard`.
