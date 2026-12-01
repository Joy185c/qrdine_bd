import { DbExecutor } from '@/lib/db';

export interface TenantEntitlements {
  subscriptionId: string;
  planCode: string;
  planName: string;
  status: string;
  isUsable: boolean;
  maxTables: number;
  maxBranches: number;
  maxStaff: number;
  maxMenuItems: number;
  monthlyOrderLimit: number;
  storageMb: number;
  features: Record<string, boolean>;
}

export class EntitlementError extends Error {
  status = 403;
  code: string;
  constructor(message: string, code = 'ENTITLEMENT_EXCEEDED') {
    super(message);
    this.code = code;
  }
}

export async function fetchTenantEntitlements(
  db: DbExecutor,
  restaurantId: string
): Promise<TenantEntitlements> {
  const { rows } = await db.query<{
    subscription_id: string;
    plan_code: string;
    plan_name: string;
    status: string;
    current_period_end: string;
    grace_ends_at: string | null;
    is_comp: boolean;
    max_tables: number;
    max_branches: number;
    max_staff: number;
    max_menu_items: number;
    monthly_order_limit: number;
    storage_mb: number;
    features: Record<string, boolean>;
  }>(
    `SELECT
       s.id AS subscription_id, sp.code AS plan_code, sp.name AS plan_name,
       s.status, s.current_period_end, s.grace_ends_at, s.is_comp,
       pe.max_tables, pe.max_branches, pe.max_staff, pe.max_menu_items,
       pe.monthly_order_limit, pe.storage_mb, pe.features
     FROM subscriptions s
     JOIN plan_versions pv ON pv.id = s.plan_version_id
     JOIN subscription_plans sp ON sp.id = pv.plan_id
     JOIN plan_entitlements pe ON pe.plan_version_id = pv.id
     WHERE s.restaurant_id = $1
     ORDER BY s.created_at DESC
     LIMIT 1`,
    [restaurantId]
  );

  if (rows.length === 0) {
    return {
      subscriptionId: '',
      planCode: 'none',
      planName: 'No Plan',
      status: 'expired',
      isUsable: false,
      maxTables: 5,
      maxBranches: 1,
      maxStaff: 3,
      maxMenuItems: 20,
      monthlyOrderLimit: 200,
      storageMb: 100,
      features: {},
    };
  }

  const r = rows[0];
  const now = Date.now();
  const periodEndMs = new Date(r.current_period_end).getTime();
  const graceEndMs = r.grace_ends_at ? new Date(r.grace_ends_at).getTime() : 0;

  const usableStatuses = new Set(['trial', 'active', 'grace', 'past_due']);
  let effectiveStatus = r.status;
  let isUsable = usableStatuses.has(r.status);

  if (isUsable && !r.is_comp && periodEndMs < now && graceEndMs < now) {
    isUsable = false;
    effectiveStatus = 'expired';
  }

  return {
    subscriptionId: r.subscription_id,
    planCode: r.plan_code,
    planName: r.plan_name,
    status: effectiveStatus,
    isUsable,
    maxTables: r.max_tables,
    maxBranches: r.max_branches,
    maxStaff: r.max_staff,
    maxMenuItems: r.max_menu_items,
    monthlyOrderLimit: r.monthly_order_limit,
    storageMb: r.storage_mb,
    features: r.features ?? {},
  };
}

export async function assertPlanActive(db: DbExecutor, restaurantId: string): Promise<TenantEntitlements> {
  const ent = await fetchTenantEntitlements(db, restaurantId);
  if (!ent.isUsable) {
    throw new EntitlementError(
      `Subscription is ${ent.status}. Please renew or contact support.`,
      'SUBSCRIPTION_INACTIVE'
    );
  }
  return ent;
}

export async function assertMonthlyOrderLimit(db: DbExecutor, restaurantId: string): Promise<TenantEntitlements> {
  const ent = await assertPlanActive(db, restaurantId);
  const { rows } = await db.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM orders
     WHERE restaurant_id = $1 AND created_at >= DATE_TRUNC('month', NOW())
       AND status NOT IN ('cancelled', 'rejected')`,
    [restaurantId]
  );
  if (Number(rows[0].cnt) >= ent.monthlyOrderLimit) {
    throw new EntitlementError(
      `Monthly order limit (${ent.monthlyOrderLimit}) reached for ${ent.planName}. Upgrade plan to continue accepting orders.`,
      'MONTHLY_ORDER_LIMIT_REACHED'
    );
  }
  return ent;
}

export async function assertTableLimit(db: DbExecutor, restaurantId: string): Promise<void> {
  const ent = await assertPlanActive(db, restaurantId);
  const { rows } = await db.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM restaurant_tables WHERE restaurant_id = $1`,
    [restaurantId]
  );
  if (Number(rows[0].cnt) >= ent.maxTables) {
    throw new EntitlementError(
      `Plan limit reached: ${ent.planName} allows up to ${ent.maxTables} tables. Upgrade to add more.`,
      'MAX_TABLES_REACHED'
    );
  }
}

export async function assertMenuItemLimit(db: DbExecutor, restaurantId: string): Promise<void> {
  const ent = await assertPlanActive(db, restaurantId);
  const { rows } = await db.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM menu_items WHERE restaurant_id = $1 AND deleted_at IS NULL`,
    [restaurantId]
  );
  if (Number(rows[0].cnt) >= ent.maxMenuItems) {
    throw new EntitlementError(
      `Plan limit reached: ${ent.planName} allows up to ${ent.maxMenuItems} menu items.`,
      'MAX_MENU_ITEMS_REACHED'
    );
  }
}

export async function assertStaffLimit(db: DbExecutor, restaurantId: string): Promise<void> {
  const ent = await assertPlanActive(db, restaurantId);
  const { rows } = await db.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM restaurant_memberships WHERE restaurant_id = $1 AND status != 'disabled'`,
    [restaurantId]
  );
  if (Number(rows[0].cnt) >= ent.maxStaff) {
    throw new EntitlementError(
      `Plan limit reached: ${ent.planName} allows up to ${ent.maxStaff} active staff accounts.`,
      'MAX_STAFF_REACHED'
    );
  }
}

export async function assertBranchLimit(db: DbExecutor, restaurantId: string): Promise<void> {
  const ent = await assertPlanActive(db, restaurantId);
  const { rows } = await db.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM restaurant_branches WHERE restaurant_id = $1 AND is_active = TRUE`,
    [restaurantId]
  );
  if (Number(rows[0].cnt) >= ent.maxBranches) {
    throw new EntitlementError(
      `Plan limit reached: ${ent.planName} allows up to ${ent.maxBranches} active branch(es). Upgrade to add more.`,
      'MAX_BRANCHES_REACHED'
    );
  }
}
