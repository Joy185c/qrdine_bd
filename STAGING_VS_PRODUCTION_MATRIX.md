# QRDine — Staging vs Production Separation Matrix

**CRITICAL RULE:** Never share databases, cryptographic signing secrets, or live payment credentials between Local, Staging, and Production.

| Component / Variable | Local Development | Staging Environment | Production Environment |
|---|---|---|---|
| `NODE_ENV` | `development` | `production` | `production` |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | `https://staging.yourdomain.com` | `https://app.yourdomain.com` |
| **Database (`DATABASE_URL`)** | Unset (embedded PGlite `.data/qrdine-pg`) | Dedicated Staging Supabase (`qrdine-staging`) | Dedicated Production Supabase (`qrdine-prod`) |
| `ALLOW_PGLITE_IN_PROD` | `false` | `false` | `false` (must NEVER be `true`) |
| `DATABASE_SSL` | `false` | `true` | `true` |
| `AUTH_JWT_SECRET` | Dev fallback | 32+ byte random hex (**Staging key**) | 32+ byte random hex (**Unique Prod key**) |
| `QR_SIGNING_SECRET` | Dev fallback | 32+ byte random hex (**Staging key**) | 32+ byte random hex (**Unique Prod key**) |
| `ORDER_TOKEN_SECRET` | Dev fallback | 32+ byte random hex (**Staging key**) | 32+ byte random hex (**Unique Prod key**) |
| **Supabase Storage** | Local disk (`.data/uploads/`) | Staging Supabase bucket `menu-images` | Prod Supabase bucket `menu-images` |
| `SUPABASE_SERVICE_ROLE_KEY` | Unset | Staging `service_role` key | Prod `service_role` key |
| **Email (`RESEND_API_KEY` / SMTP)** | Unset (`dev_log` console only) | Resend test key or verified sandbox domain | Verified Prod domain key (`EMAIL_FROM` on prod domain) |
| **SSLCommerz Mode (`SSLCOMMERZ_SANDBOX`)** | `true` (local simulator) | `true` (**Sandbox Store ID/Pass only**) | `false` (**Live Merchant Store ID/Pass only**) |
| **SSLCommerz Webhook (`ipn_url`)** | `localhost:3000` simulator | `https://staging.../api/payments/sslcommerz/webhook` | `https://app.../api/payments/sslcommerz/webhook` |
| `SEED_DEMO_DATA` | `true` (dev auto-seed) | `true` or `false` (test restaurants OK) | **`false` (NEVER seed demo accounts in prod)** |
| `SUPER_ADMIN_EMAIL` / `PASSWORD` | `admin@qrdine.app` (demo) | Staging admin email + strong password | Real owner email + 16+ char password + **TOTP 2FA** |
| **Backups** | Manual | Optional | Daily automated PITR + `pg_dump` + monthly restore drill |
