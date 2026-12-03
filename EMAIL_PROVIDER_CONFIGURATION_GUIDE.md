# Email Provider Configuration Guide

## Central QRDine Provider (Super Admin)
1. Navigate to **Super Admin -> Email Center -> Platform**.
2. Select `Resend (Central)` (or `SMTP Fallback`), set the central sending domain (default `notify.qrdine.com`) and sender address (default `orders@notify.qrdine.com`).
3. Configure global daily/monthly limits, reserved transactional percentage (`reserved_transactional_pct`), and marketing daily cap.
4. Click **Save Platform Config**, then **Test Connection & DNS** to validate credentials and inspect required SPF/DKIM/DMARC DNS records.

## Provider Environment Variables
- `RESEND_API_KEY`: Central Resend API key (or stored encrypted in `platform_email_config.central_api_key_encrypted`).
- `RESEND_WEBHOOK_SECRET`: Svix webhook signing secret (`whsec_...`) for `/api/webhooks/email/resend`.
- `EMAIL_CREDENTIALS_KEY`: Optional dedicated 32+ char key for AES-256-GCM encryption of stored provider credentials (falls back to `AUTH_JWT_SECRET`).
- `EMAIL_WORKER_CRON_SECRET`: Bearer token for `/api/internal/email-worker` scheduled queue draining.

## Local & Staging Simulation
When `RESEND_API_KEY` is absent in local/CI environments, `resolveCentralEmailProvider` automatically uses `MockEmailAdapter` (`src/lib/email/providers/mock.ts`) so end-to-end queue, rules, and quota flows can be tested without external provider credentials.
