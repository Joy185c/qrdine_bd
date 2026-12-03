import type { DbExecutor } from '@/lib/db';

export interface TenantQuotaSnapshot {
  serviceMode: 'standard' | 'premium_managed' | 'premium_own_provider';
  planCode: string;
  planName: string;
  allowCustomDomain: boolean;
  allowOwnProvider: boolean;
  allowMarketing: boolean;
  priorityQueue: boolean;
  limits: {
    dailyTransactional: number;
    monthlyTransactional: number;
    dailyMarketing: number;
    monthlyMarketing: number;
  };
  usage: {
    todayTransactionalCentral: number;
    monthTransactionalCentral: number;
    todayMarketingCentral: number;
    monthMarketingCentral: number;
    todayTransactionalOwn: number;
    monthTransactionalOwn: number;
    todayMarketingOwn: number;
    monthMarketingOwn: number;
  };
  remaining: {
    dailyTransactional: number;
    monthlyTransactional: number;
    dailyMarketing: number;
    monthlyMarketing: number;
  };
  global: {
    dailyLimit: number;
    monthlyLimit: number;
    reservedTransactionalPct: number;
    marketingDailyLimit: number;
    todayCentralTotal: number;
    monthCentralTotal: number;
    todayCentralMarketing: number;
  };
}

export async function getTenantEmailQuotaSnapshot(
  db: DbExecutor,
  restaurantId: string
): Promise<TenantQuotaSnapshot> {
  const { rows: [settings] } = await db.query<{
    service_mode: 'standard' | 'premium_managed' | 'premium_own_provider';
    plan_id: string | null;
    daily_transactional_limit_override: number | null;
    monthly_transactional_limit_override: number | null;
    daily_marketing_limit_override: number | null;
    monthly_marketing_limit_override: number | null;
  }>(
    `SELECT service_mode, plan_id,
            daily_transactional_limit_override, monthly_transactional_limit_override,
            daily_marketing_limit_override, monthly_marketing_limit_override
     FROM tenant_email_settings WHERE restaurant_id = $1 LIMIT 1`,
    [restaurantId]
  );

  // Check active subscription if any
  const { rows: [activeSub] } = await db.query<{ plan_id: string; status: string }>(
    `SELECT plan_id, status FROM tenant_email_subscriptions
     WHERE restaurant_id = $1 AND status IN ('active', 'grace_period') AND current_period_end > NOW()
     ORDER BY created_at DESC LIMIT 1`,
    [restaurantId]
  );

  const effectivePlanId = activeSub?.plan_id ?? settings?.plan_id ?? null;

  const { rows: [plan] } = await db.query<{
    code: string;
    name: string;
    service_tier: 'standard' | 'premium_managed' | 'premium_own_provider';
    daily_transactional_limit: number;
    monthly_transactional_limit: number;
    daily_marketing_limit: number;
    monthly_marketing_limit: number;
    allow_custom_domain: boolean;
    allow_own_provider: boolean;
    allow_marketing: boolean;
    priority_queue: boolean;
  }>(
    effectivePlanId
      ? `SELECT code, name, service_tier, daily_transactional_limit, monthly_transactional_limit,
                daily_marketing_limit, monthly_marketing_limit, allow_custom_domain,
                allow_own_provider, allow_marketing, priority_queue
         FROM email_subscription_plans WHERE id = $1 LIMIT 1`
      : `SELECT code, name, service_tier, daily_transactional_limit, monthly_transactional_limit,
                daily_marketing_limit, monthly_marketing_limit, allow_custom_domain,
                allow_own_provider, allow_marketing, priority_queue
         FROM email_subscription_plans WHERE code = 'standard_free' LIMIT 1`,
    effectivePlanId ? [effectivePlanId] : []
  );

  const serviceMode = activeSub ? plan?.service_tier ?? 'standard' : settings?.service_mode ?? 'standard';
  const limits = {
    dailyTransactional: settings?.daily_transactional_limit_override ?? plan?.daily_transactional_limit ?? 100,
    monthlyTransactional: settings?.monthly_transactional_limit_override ?? plan?.monthly_transactional_limit ?? 2000,
    dailyMarketing: settings?.daily_marketing_limit_override ?? plan?.daily_marketing_limit ?? 0,
    monthlyMarketing: settings?.monthly_marketing_limit_override ?? plan?.monthly_marketing_limit ?? 0,
  };

  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);

  const { rows: usageRows } = await db.query<{
    usage_date: string;
    provider_scope: 'central' | 'shop_owned';
    category: 'transactional' | 'marketing';
    sent_count: number;
  }>(
    `SELECT usage_date::text AS usage_date, provider_scope, category, sent_count
     FROM email_usage_ledger
     WHERE restaurant_id = $1 AND usage_month = $2`,
    [restaurantId, month]
  );

  const usage = {
    todayTransactionalCentral: 0,
    monthTransactionalCentral: 0,
    todayMarketingCentral: 0,
    monthMarketingCentral: 0,
    todayTransactionalOwn: 0,
    monthTransactionalOwn: 0,
    todayMarketingOwn: 0,
    monthMarketingOwn: 0,
  };

  for (const r of usageRows) {
    const isToday = r.usage_date.slice(0, 10) === today;
    if (r.provider_scope === 'central' && r.category === 'transactional') {
      usage.monthTransactionalCentral += r.sent_count;
      if (isToday) usage.todayTransactionalCentral += r.sent_count;
    } else if (r.provider_scope === 'central' && r.category === 'marketing') {
      usage.monthMarketingCentral += r.sent_count;
      if (isToday) usage.todayMarketingCentral += r.sent_count;
    } else if (r.provider_scope === 'shop_owned' && r.category === 'transactional') {
      usage.monthTransactionalOwn += r.sent_count;
      if (isToday) usage.todayTransactionalOwn += r.sent_count;
    } else if (r.provider_scope === 'shop_owned' && r.category === 'marketing') {
      usage.monthMarketingOwn += r.sent_count;
      if (isToday) usage.todayMarketingOwn += r.sent_count;
    }
  }

  const { rows: [globalCfg] } = await db.query<{
    global_daily_limit: number;
    global_monthly_limit: number;
    reserved_transactional_pct: number;
    marketing_daily_limit: number;
  }>(
    `SELECT global_daily_limit, global_monthly_limit, reserved_transactional_pct, marketing_daily_limit
     FROM platform_email_config WHERE id = 'global' LIMIT 1`
  );

  const { rows: [globalUsage] } = await db.query<{
    today_total: string;
    month_total: string;
    today_marketing: string;
  }>(
    `SELECT
       COALESCE(SUM(CASE WHEN usage_date = $1::date THEN sent_count ELSE 0 END), 0)::text AS today_total,
       COALESCE(SUM(sent_count), 0)::text AS month_total,
       COALESCE(SUM(CASE WHEN usage_date = $1::date AND category = 'marketing' THEN sent_count ELSE 0 END), 0)::text AS today_marketing
     FROM email_usage_ledger
     WHERE provider_scope = 'central' AND usage_month = $2`,
    [today, month]
  );

  const usedTxToday = serviceMode === 'premium_own_provider' ? usage.todayTransactionalOwn : usage.todayTransactionalCentral;
  const usedTxMonth = serviceMode === 'premium_own_provider' ? usage.monthTransactionalOwn : usage.monthTransactionalCentral;
  const usedMktToday = serviceMode === 'premium_own_provider' ? usage.todayMarketingOwn : usage.todayMarketingCentral;
  const usedMktMonth = serviceMode === 'premium_own_provider' ? usage.monthMarketingOwn : usage.monthMarketingCentral;

  return {
    serviceMode,
    planCode: plan?.code ?? 'standard_free',
    planName: plan?.name ?? 'Standard QRDine Email',
    allowCustomDomain: Boolean(plan?.allow_custom_domain),
    allowOwnProvider: Boolean(plan?.allow_own_provider),
    allowMarketing: Boolean(plan?.allow_marketing),
    priorityQueue: Boolean(plan?.priority_queue),
    limits,
    usage,
    remaining: {
      dailyTransactional: Math.max(0, limits.dailyTransactional - usedTxToday),
      monthlyTransactional: Math.max(0, limits.monthlyTransactional - usedTxMonth),
      dailyMarketing: Math.max(0, limits.dailyMarketing - usedMktToday),
      monthlyMarketing: Math.max(0, limits.monthlyMarketing - usedMktMonth),
    },
    global: {
      dailyLimit: globalCfg?.global_daily_limit ?? 10000,
      monthlyLimit: globalCfg?.global_monthly_limit ?? 250000,
      reservedTransactionalPct: globalCfg?.reserved_transactional_pct ?? 70,
      marketingDailyLimit: globalCfg?.marketing_daily_limit ?? 3000,
      todayCentralTotal: Number(globalUsage?.today_total ?? 0),
      monthCentralTotal: Number(globalUsage?.month_total ?? 0),
      todayCentralMarketing: Number(globalUsage?.today_marketing ?? 0),
    },
  };
}

export async function reserveAndConsumeQuota(
  db: DbExecutor,
  params: {
    restaurantId: string;
    category: 'transactional' | 'marketing';
    providerScope: 'central' | 'shop_owned';
  }
): Promise<{ allowed: boolean; reason?: string }> {
  const snap = await getTenantEmailQuotaSnapshot(db, params.restaurantId);
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);

  if (params.category === 'marketing' && !snap.allowMarketing) {
    return { allowed: false, reason: 'Marketing email requires an active Premium email plan.' };
  }

  // Shop-owned provider usage is tracked separately and NEVER consumes QRDine central quota
  if (params.providerScope === 'shop_owned') {
    if (params.category === 'transactional') {
      if (snap.usage.todayTransactionalOwn >= snap.limits.dailyTransactional) {
        return { allowed: false, reason: 'Tenant daily transactional limit reached.' };
      }
      if (snap.usage.monthTransactionalOwn >= snap.limits.monthlyTransactional) {
        return { allowed: false, reason: 'Tenant monthly transactional limit reached.' };
      }
    } else {
      if (snap.usage.todayMarketingOwn >= snap.limits.dailyMarketing) {
        return { allowed: false, reason: 'Tenant daily marketing limit reached.' };
      }
      if (snap.usage.monthMarketingOwn >= snap.limits.monthlyMarketing) {
        return { allowed: false, reason: 'Tenant monthly marketing limit reached.' };
      }
    }
  } else {
    // Central QRDine-managed quota checks
    if (params.category === 'transactional') {
      if (snap.usage.todayTransactionalCentral >= snap.limits.dailyTransactional) {
        return { allowed: false, reason: 'Daily transactional email quota reached for this shop.' };
      }
      if (snap.usage.monthTransactionalCentral >= snap.limits.monthlyTransactional) {
        return { allowed: false, reason: 'Monthly transactional email quota reached for this shop.' };
      }
      if (snap.global.todayCentralTotal >= snap.global.dailyLimit) {
        return { allowed: false, reason: 'Global central daily email limit reached.' };
      }
      if (snap.global.monthCentralTotal >= snap.global.monthlyLimit) {
        return { allowed: false, reason: 'Global central monthly email limit reached.' };
      }
    } else {
      if (snap.usage.todayMarketingCentral >= snap.limits.dailyMarketing) {
        return { allowed: false, reason: 'Daily marketing email quota reached for this shop.' };
      }
      if (snap.usage.monthMarketingCentral >= snap.limits.monthlyMarketing) {
        return { allowed: false, reason: 'Monthly marketing email quota reached for this shop.' };
      }
      // Protect reserved transactional capacity globally
      const maxMarketingFromGlobal = Math.floor(
        (snap.global.dailyLimit * (100 - snap.global.reservedTransactionalPct)) / 100
      );
      const effectiveMarketingCap = Math.min(snap.global.marketingDailyLimit, maxMarketingFromGlobal);
      if (snap.global.todayCentralMarketing >= effectiveMarketingCap) {
        return { allowed: false, reason: 'Global marketing capacity reached; transactional capacity is reserved.' };
      }
      if (snap.global.todayCentralTotal >= snap.global.dailyLimit) {
        return { allowed: false, reason: 'Global central daily email limit reached.' };
      }
    }
  }

  // Atomically increment ledger
  await db.query(
    `INSERT INTO email_usage_ledger (restaurant_id, usage_date, usage_month, provider_scope, category, sent_count)
     VALUES ($1, $2::date, $3, $4, $5, 1)
     ON CONFLICT (COALESCE(restaurant_id, '00000000-0000-0000-0000-000000000000'::uuid), usage_date, provider_scope, category)
     DO UPDATE SET sent_count = email_usage_ledger.sent_count + 1, updated_at = NOW()`,
    [params.restaurantId, today, month, params.providerScope, params.category]
  );

  return { allowed: true };
}
