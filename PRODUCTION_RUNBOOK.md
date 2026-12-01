# QR Dine — Production Operations Runbook

## 1. Startup & Preflight Verification

Before launching or deploying any release:

```bash
npm run verify:prod
npm run migrate
npm run build
```

Ensure `GET /api/health` returns HTTP `200` with:
- `"ok": true`
- `"productionDbReady": true` (using managed PostgreSQL via `DATABASE_URL`)
- `"migrationVersion": "0007_phase3_launch.sql"` (or latest SQL file)
- `"emailConfigured": true`
- `"paymentGatewayMode": "live"` and `"paymentCredentialsConfigured": true` (for live payments)

---

## 2. Monitoring & Alert Triage

1. **Super Admin Console (`/super-admin` → System Monitoring):**
   - Tracks 24h failed payments, payments flagged `needs_reconciliation`, failed email deliveries (`email_delivery_logs`), invalid/failed payment webhooks (`payment_webhook_events`), locked user accounts, overdue orders (`> 15m` past ETA), and active SSE subscribers.
2. **External Health Probe:**
   - Poll `GET /api/health` every 30s. Alert immediately on HTTP `500` or `latencyMs > 2000`.
3. **Never Log Sensitive Data:**
   - Do not dump raw `AUTH_JWT_SECRET`, `QR_SIGNING_SECRET`, `ORDER_TOKEN_SECRET`, SSLCommerz passwords, reset/verification links, or session cookies in production logs.

---

## 3. Database Backup & Restore Verification

1. **Automated Backups:**
   - Production PostgreSQL: run daily `pg_dump --format=custom` (or `npm run db:backup`) plus continuous managed WAL/PITR retention (at least 14 days).
   - Pre-migration snapshot: always run `npm run db:backup` before executing `npm run migrate`.
2. **Restore Drill:**
   - Verify backup archives via `npm run db:restore-verify` (in production, supply `RESTORE_TEST_DATABASE_URL` pointing to an isolated staging database to validate full `pg_restore` replay).
   - Confirm row counts (`restaurants`, `orders`, `payments`) and `qrdine_app` role existence after restore.

---

## 4. Incident Playbooks

### A. Payment Reconciliation Mismatch (`needs_reconciliation = TRUE`)
1. Open `/super-admin` → **System Monitoring** or query `payments WHERE needs_reconciliation = TRUE`.
2. Cross-check `payment_transactions.gateway_tran_id` and `gateway_val_id` inside the SSLCommerz Merchant Portal.
3. Never mark an unpaid order paid manually without gateway settlement proof; if mismatch was due to fee/rounding, resolve in merchant portal or issue partial/full refund via `/admin` → **Cash & Closing**.

### B. Email Delivery Failures
1. Check `email_delivery_logs` via `/super-admin` → **System Monitoring**.
2. Verify `RESEND_API_KEY` or `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS` and `EMAIL_FROM` domain SPF/DKIM verification.
3. Email outages never block orders or user registration.

### C. Compromised Tenant / Abuse Lock-Down
1. In `/super-admin` → **Restaurants & Approvals**, click **Suspend** on the affected tenant (immediately blocks staff API access via `requireTenantAuth` and blocks new orders).
2. Revoke active sessions in `user_sessions` (`UPDATE user_sessions SET revoked_at = NOW() WHERE active_restaurant_id = '<tenant_id>'`).

### D. Emergency Release Rollback
1. All SQL migrations (`0001`–`0007`) are additive (`IF NOT EXISTS`).
2. Re-deploy the previous application image/commit (`docker compose -f docker-compose.prod.yml up -d --no-deps web`) without rolling back additive schema columns.
