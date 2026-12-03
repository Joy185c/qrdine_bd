import type { DbExecutor } from '@/lib/db';

export interface VerifiedCustomerStatus {
  userId: string;
  email: string | null;
  phone: string | null;
  isActive: boolean;
  emailVerifiedAt: string | null;
  isVerifiedCustomer: boolean;
}

/**
 * Backend-authoritative check for verified customer identity.
 * Never trusts client-supplied flags.
 */
export async function getCustomerVerifiedStatus(
  db: DbExecutor,
  userId: string
): Promise<VerifiedCustomerStatus | null> {
  const { rows } = await db.query<{
    id: string;
    email: string | null;
    phone: string | null;
    is_active: boolean;
    email_verified_at: string | null;
  }>(
    `SELECT id, email, phone, is_active, email_verified_at
     FROM users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const u = rows[0];
  if (!u) return null;
  return {
    userId: u.id,
    email: u.email,
    phone: u.phone,
    isActive: u.is_active,
    emailVerifiedAt: u.email_verified_at,
    isVerifiedCustomer: Boolean(u.is_active && u.email && u.email_verified_at),
  };
}

/**
 * Ensures a tenant-specific customer profile and identity link exist for a registered user.
 */
export async function ensureTenantCustomerProfile(
  db: DbExecutor,
  params: {
    restaurantId: string;
    userId: string;
    displayName?: string | null;
    phone?: string | null;
    email?: string | null;
  }
): Promise<{ customerId: string }> {
  const { rows: [existing] } = await db.query<{ id: string }>(
    `SELECT id FROM customers WHERE restaurant_id = $1 AND user_id = $2 LIMIT 1`,
    [params.restaurantId, params.userId]
  );

  let customerId = existing?.id;

  if (!customerId) {
    const { rows: [u] } = await db.query<{
      email: string | null;
      phone: string | null;
      full_name: string | null;
    }>(
      `SELECT u.email, u.phone, up.full_name
       FROM users u
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE u.id = $1 LIMIT 1`,
      [params.userId]
    );

    const { rows: [inserted] } = await db.query<{ id: string }>(
      `INSERT INTO customers (restaurant_id, user_id, display_name, phone, email)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (restaurant_id, user_id) WHERE user_id IS NOT NULL
       DO UPDATE SET
         display_name = COALESCE(EXCLUDED.display_name, customers.display_name),
         phone = COALESCE(EXCLUDED.phone, customers.phone),
         email = COALESCE(EXCLUDED.email, customers.email),
         updated_at = NOW()
       RETURNING id`,
      [
        params.restaurantId,
        params.userId,
        params.displayName ?? u?.full_name ?? null,
        params.phone ?? u?.phone ?? null,
        params.email ?? u?.email ?? null,
      ]
    );
    customerId = inserted.id;
  }

  await db.query(
    `INSERT INTO customer_identity_links (restaurant_id, customer_id, user_id, verified_via)
     VALUES ($1, $2, $3, 'account_session')
     ON CONFLICT (restaurant_id, user_id) DO NOTHING`,
    [params.restaurantId, customerId, params.userId]
  );

  return { customerId };
}

/**
 * Updates marketing consent for a tenant customer profile and synchronizes
 * Email Center suppressions + customer_consent_audit.
 */
export async function updateCustomerMarketingConsent(
  db: DbExecutor,
  params: {
    restaurantId: string;
    userId: string;
    optIn: boolean;
    source?: string;
  }
): Promise<{ customerId: string; marketingOptIn: boolean }> {
  const { customerId } = await ensureTenantCustomerProfile(db, {
    restaurantId: params.restaurantId,
    userId: params.userId,
  });

  const { rows: [cust] } = await db.query<{ email: string | null }>(
    `UPDATE customers
     SET marketing_opt_in = $1,
         marketing_opt_in_at = CASE WHEN $1 = TRUE THEN NOW() ELSE marketing_opt_in_at END,
         marketing_opt_out_at = CASE WHEN $1 = FALSE THEN NOW() ELSE marketing_opt_out_at END,
         updated_at = NOW()
     WHERE restaurant_id = $2 AND id = $3
     RETURNING email`,
    [params.optIn, params.restaurantId, customerId]
  );

  await db.query(
    `UPDATE user_profiles SET marketing_consent_updated_at = NOW(), updated_at = NOW() WHERE user_id = $1`,
    [params.userId]
  );

  const email = cust?.email?.trim().toLowerCase();
  if (email) {
    if (params.optIn) {
      await db.query(
        `DELETE FROM email_suppressions
         WHERE restaurant_id = $1 AND LOWER(email) = $2 AND reason = 'unsubscribed'`,
        [params.restaurantId, email]
      );
    } else {
      await db.query(
        `INSERT INTO email_suppressions (restaurant_id, email, reason, scope)
         VALUES ($1, $2, 'unsubscribed', 'tenant')
         ON CONFLICT (COALESCE(restaurant_id, '00000000-0000-0000-0000-000000000000'::uuid), LOWER(email), reason)
         DO NOTHING`,
        [params.restaurantId, email]
      );
    }
  }

  await db.query(
    `INSERT INTO customer_consent_audit (restaurant_id, customer_id, user_id, consent_type, granted, source)
     VALUES ($1, $2, $3, 'marketing_email', $4, $5)`,
    [params.restaurantId, customerId, params.userId, params.optIn, params.source ?? 'customer_portal']
  );

  return { customerId, marketingOptIn: params.optIn };
}
