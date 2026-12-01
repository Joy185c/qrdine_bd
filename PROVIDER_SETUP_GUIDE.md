# QRDine — Step-by-Step Provider Setup Guide

Beginner-friendly instructions for creating each external account and collecting the exact credentials QRDine needs.

---

## 1. Supabase (PostgreSQL Database + Image Storage)

- **Official Website:** https://supabase.com
- **Account Type:** Developer / Organization account (Free tier works for Staging; Pro tier recommended for Production daily backups/PITR).
- **Credit Card Required:** No for Free tier; Yes for Pro tier.
- **Sandbox Available:** Yes — create two separate projects (`qrdine-staging` on Free tier, `qrdine-prod` for Production).

### Steps to Collect Credentials
1. Sign in at https://supabase.com/dashboard and click **New Project**.
2. Choose **Singapore (`ap-southeast-1`)** (closest to Bangladesh) and set a strong database password (save it safely).
3. **Apply QRDine Database Schema:**
   - Open **SQL Editor** → **New Query**.
   - Paste the entire contents of `supabase/qrdine_supabase_full.sql` and click **Run**.
   - This creates all 91 tables, the `qrdine_app` RLS role, and the `menu-images` storage bucket.
4. **Copy Database Connection String (`DATABASE_URL`):**
   - Go to **Project Settings** (gear icon) → **Database** → **Connection string**.
   - Select **Session pooler** (port `5432`) or **Direct connection**.
   - Copy the URI and replace `[YOUR-PASSWORD]` with your DB password.
   - Set `DATABASE_SSL=true`.
5. **Copy Storage Credentials (`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`):**
   - Go to **Project Settings** → **API**.
   - Copy **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`.
   - Reveal & copy **`service_role` secret** → `SUPABASE_SERVICE_ROLE_KEY` (**NEVER** expose this in browser code).
   - Set `SUPABASE_IMAGE_BUCKET=menu-images`.

---

## 2. Transactional Email Provider (Resend OR SMTP)

QRDine supports **Resend** (`RESEND_API_KEY`) or any standard **SMTP** server (`SMTP_HOST`). Choose one:

### Option A: Resend (Recommended)
- **Official Website:** https://resend.com
- **Account Type:** Standard account (Free tier: 3,000 emails/month, 100/day).
- **Credit Card Required:** No for Free tier.
- **Steps:**
  1. Sign up at https://resend.com and go to **Domains** → **Add Domain** (e.g. `qrdine.app` or `mail.yourdomain.com`).
  2. Add the shown DNS `TXT` (SPF/DKIM) records at your domain registrar and click **Verify**.
  3. Go to **API Keys** → **Create API Key** (Sending access) → copy key (`re_...`) into `RESEND_API_KEY`.
  4. Set `EMAIL_FROM="QR Dine <no-reply@yourdomain.com>"`.

### Option B: SMTP (Brevo / Postmark / Mailgun / Zoho / Gmail App Password)
- **Official Website:** e.g. https://www.brevo.com or your mail host.
- **Steps:**
  1. Open SMTP / Transactional settings in your mail provider dashboard.
  2. Copy:
     - `SMTP_HOST` (e.g. `smtp-relay.brevo.com`)
     - `SMTP_PORT` (`587` for STARTTLS, `465` for SSL)
     - `SMTP_SECURE` (`false` for `587`, `true` for `465`)
     - `SMTP_USER`
     - `SMTP_PASS`
     - `EMAIL_FROM`

---

## 3. SSLCommerz (Bangladesh Payment Gateway)

### Code Audit Summary (VERIFIED)
- **Initiation (`src/lib/payments/adapter.ts`):** Uses `https://sandbox.sslcommerz.com/gwprocess/v4/api.php` when `SSLCOMMERZ_SANDBOX=true` and `https://securepay.sslcommerz.com/gwprocess/v4/api.php` when `SSLCOMMERZ_SANDBOX=false`. If credentials are empty, falls back to local `/checkout/sandbox-gateway` simulator.
- **Callbacks & IPN:** Sends `success_url`, `fail_url`, `cancel_url` to `/api/payments/sslcommerz/callback` and `ipn_url` to `/api/payments/sslcommerz/webhook`.
- **Verification:** `webhook/route.ts` verifies `verify_sign`/`verify_key` MD5 signature + server-to-server validation + amount/currency/order match + idempotency via `payment_webhook_events`.
- **Refunds:** Phase 5 records partial/full refunds internally in `refunds` + `ledger_entries` with idempotency; live SSLCommerz gateway refund API calls must be processed via SSLCommerz Merchant Portal or a future refund API integration.

### A. Sandbox Account (For Staging)
- **Official Website:** https://developer.sslcommerz.com/registration/
- **Free/Paid:** Free. **Credit Card:** Not required.
- **Steps:** Register with your email → receive **Sandbox Store ID** (`SSLCOMMERZ_STORE_ID`) and **Store Password** (`SSLCOMMERZ_STORE_PASSWORD`) → set `SSLCOMMERZ_SANDBOX=true`.

### B. Live Merchant Account (For Production)
- **Official Website:** https://www.sslcommerz.com
- **Account Type:** Registered Bangladesh Business Merchant account.
- **Documents Required:** Trade License, NID, Bank Account details, TIN/BIN, live website with Terms/Privacy/Refund Policy pages.
- **Steps:**
  1. Complete merchant onboarding & KYC approval with SSLCommerz.
  2. Log in to SSLCommerz Merchant Panel → copy live `Store ID` and `Store Password`.
  3. Set `SSLCOMMERZ_SANDBOX=false` in Production environment variables only.
  4. Configure IPN URL in SSLCommerz Merchant Panel: `https://yourdomain.com/api/payments/sslcommerz/webhook`.

---

## 4. App Hosting, Domain & HTTPS

- **Recommended Hosting for QRDine:** A persistent **Node.js container host** (Railway, Render, Fly.io, or Docker VPS using `Dockerfile` / `docker-compose.prod.yml`) so `realtimeBus` (KDS/order SSE) and in-memory rate limiting work across requests. *(Vercel works for SSR/APIs, but SSE realtime & rate-limit buckets do not share state across serverless functions without Redis.)*
- **Domain & DNS:**
  1. Purchase domain at Cloudflare / Namecheap / GoDaddy.
  2. Point `app.yourdomain.com` (and `staging.yourdomain.com`) `CNAME` or `A` record to your hosting provider.
  3. Enable automatic HTTPS/TLS certificate (Let's Encrypt / Cloudflare / host-managed).
  4. Set `NEXT_PUBLIC_APP_URL=https://app.yourdomain.com`.

---

## 5. Optional / Future Services (Not Needed for Staging)
- **Redis / Upstash (https://upstash.com):** Free tier available; only needed if scaling QRDine to multiple parallel containers or Vercel serverless.
- **SMS Gateway (SSL Wireless / Twilio):** Not yet wired in `src/` code; defer until SMS adapter is added.
- **Sentry / Monitoring:** Connect after production launch for centralized error alerts.
