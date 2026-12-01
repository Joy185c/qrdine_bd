import { DbExecutor, withPlatformContext, withTenantContext } from '@/lib/db';

export interface AuditEntryInput {
  restaurantId?: string | null;
  actorUserId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  reason?: string | null;
  beforeData?: unknown;
  afterData?: unknown;
  requestId?: string | null;
  ipAddress?: string | null;
}

const SENSITIVE_KEYS = new Set([
  'password',
  'password_hash',
  'totp_secret',
  'otp',
  'token',
  'access_token',
  'session_token',
  'card_number',
  'cvv',
  'pan',
  'secret',
]);

function redactSensitive(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitive(v);
      }
    }
    return out;
  }
  return value;
}

export async function writeAuditLog(db: DbExecutor, entry: AuditEntryInput): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs (
       restaurant_id, actor_user_id, actor_role, action, entity_type, entity_id,
       reason, before_data, after_data, request_id, ip_address
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11)`,
    [
      entry.restaurantId ?? null,
      entry.actorUserId ?? null,
      entry.actorRole,
      entry.action,
      entry.entityType,
      entry.entityId ?? null,
      entry.reason ?? null,
      entry.beforeData !== undefined ? JSON.stringify(redactSensitive(entry.beforeData)) : null,
      entry.afterData !== undefined ? JSON.stringify(redactSensitive(entry.afterData)) : null,
      entry.requestId ?? null,
      entry.ipAddress ?? null,
    ]
  );
}

export async function logAuditStandalone(entry: AuditEntryInput): Promise<void> {
  if (entry.restaurantId) {
    await withTenantContext(entry.restaurantId, async (db) => {
      await writeAuditLog(db, entry);
    });
  } else {
    await withPlatformContext(async (db) => {
      await writeAuditLog(db, entry);
    });
  }
}
