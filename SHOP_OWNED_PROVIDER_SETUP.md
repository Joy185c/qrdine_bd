# Shop-Owned Provider (BYOP) Setup Guide

## Eligibility
Requires an active `premium_byop` (`premium_own_provider`) email subscription.

## Workflow (`Shop Admin -> Email & Campaigns -> Own Provider (BYOP)`)
1. **Save Provider:** Choose `Resend API` or `Custom SMTP`, enter sender display name, sender address, sending domain, and credentials. Credentials are encrypted server-side with AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`) before saving to `tenant_email_providers`. Plaintext secrets are never returned to the browser.
2. **Validate & DNS:** Click **Validate & DNS** to verify credentials server-side and fetch/store DNS records (`email_domain_records`).
3. **Send Test Email:** Enter a recipient address and click **Send Test Email** to confirm real delivery.
4. **Activate:** Click **Activate** (blocked until validation/test succeeds). This sets `is_active = TRUE` and switches `tenant_email_settings.service_mode = 'premium_own_provider'`.
5. **Deactivate:** Reverting deactivates the shop-owned provider and falls back to `premium_managed`.
