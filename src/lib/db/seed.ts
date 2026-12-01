import bcrypt from 'bcryptjs';
import {
  rawQuery,
  withPlatformContextNoBootstrap as withPlatformContext,
  withTenantContextNoBootstrap as withTenantContext,
} from '@/lib/db';
import { getBusinessDate, hmacSha256 } from '@/lib/utils';
import { env } from '@/lib/env';

export const SYSTEM_PERMISSIONS: Array<{ code: string; category: string; description: string }> = [
  { code: 'menu.read', category: 'menu', description: 'View restaurant menu and availability' },
  { code: 'menu.write', category: 'menu', description: 'Create, edit, publish menu items and categories' },
  { code: 'orders.read', category: 'orders', description: 'View order queue and order details' },
  { code: 'orders.create_manual', category: 'orders', description: 'Create manual POS/staff orders' },
  { code: 'orders.status', category: 'orders', description: 'Transition order statuses' },
  { code: 'orders.cancel', category: 'orders', description: 'Cancel orders with reason' },
  { code: 'orders.priority', category: 'orders', description: 'Manually change order priority' },
  { code: 'orders.ping_ack', category: 'orders', description: 'Acknowledge or dismiss order pings' },
  { code: 'kds.operate', category: 'kitchen', description: 'Operate Kitchen Display System queue' },
  { code: 'tables.manage', category: 'tables', description: 'Manage tables, floor plan, sessions, and QR codes' },
  { code: 'payments.cash_verify', category: 'payments', description: 'Verify counter cash payments' },
  { code: 'payments.refund_request', category: 'payments', description: 'Request order refunds' },
  { code: 'payments.refund_approve', category: 'payments', description: 'Approve and process refunds' },
  { code: 'payments.discount_override', category: 'payments', description: 'Apply manual staff discounts' },
  { code: 'closing.manage', category: 'payments', description: 'Perform daily cash closing and reconciliation' },
  { code: 'reports.read', category: 'analytics', description: 'View sales and operations reports' },
  { code: 'reports.cost_view', category: 'analytics', description: 'View item cost and profit margins' },
  { code: 'reports.export', category: 'analytics', description: 'Export CSV reports' },
  { code: 'staff.manage', category: 'staff', description: 'Invite staff, assign roles, manage shifts' },
  { code: 'settings.manage', category: 'settings', description: 'Edit restaurant profile, theme, busy/pause mode, tax' },
  { code: 'coupons.manage', category: 'marketing', description: 'Manage restaurant coupons and loyalty programs' },
  { code: 'feedback.manage', category: 'support', description: 'View and respond to customer feedback and complaints' },
  { code: 'inventory.manage', category: 'inventory', description: 'Manage inventory items and stock adjustments' },
  { code: 'subscription.manage', category: 'billing', description: 'Manage restaurant subscription plan and invoices' },
];

export const ROLE_PERMISSION_MATRIX: Record<string, string[]> = {
  owner: SYSTEM_PERMISSIONS.map((p) => p.code),
  manager: [
    'menu.read', 'menu.write',
    'orders.read', 'orders.create_manual', 'orders.status', 'orders.cancel', 'orders.priority', 'orders.ping_ack',
    'kds.operate', 'tables.manage',
    'payments.cash_verify', 'payments.refund_request', 'payments.refund_approve', 'payments.discount_override',
    'closing.manage', 'reports.read', 'reports.export',
    'staff.manage', 'settings.manage', 'coupons.manage', 'feedback.manage', 'inventory.manage',
  ],
  cashier: [
    'menu.read', 'orders.read', 'orders.create_manual', 'orders.status', 'orders.cancel', 'orders.ping_ack',
    'payments.cash_verify', 'payments.refund_request', 'closing.manage', 'tables.manage',
  ],
  waiter: [
    'menu.read', 'orders.read', 'orders.create_manual', 'orders.status', 'orders.ping_ack', 'tables.manage',
  ],
  kitchen: [
    'orders.read', 'orders.status', 'orders.ping_ack', 'kds.operate',
  ],
  inventory: [
    'menu.read', 'menu.write', 'inventory.manage', 'reports.read',
  ],
  accountant: [
    'orders.read', 'reports.read', 'reports.cost_view', 'reports.export', 'closing.manage',
  ],
};

function makeFoodSvgDataUrl(title: string, bg: string, accent: string, emojiSymbol: string): string {
  const safeTitle = title.replace(/[<>&"]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
    <rect width="640" height="420" fill="${bg}"/>
    <circle cx="320" cy="185" r="118" fill="${accent}" fill-opacity="0.16"/>
    <circle cx="320" cy="185" r="88" fill="#ffffff" stroke="${accent}" stroke-width="3" stroke-opacity="0.35"/>
    <text x="320" y="205" text-anchor="middle" font-size="64" font-family="system-ui, sans-serif">${emojiSymbol}</text>
    <text x="320" y="346" text-anchor="middle" font-size="22" font-weight="600" fill="#27272A" font-family="system-ui, sans-serif">${safeTitle}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const CURATED_FOOD_IMAGES = [
  {
    title: 'Kacchi Biryani',
    keywords: ['biryani', 'kacchi', 'mutton', 'rice', 'bengali'],
    category: 'Signature Mains',
    url: makeFoodSvgDataUrl('Kacchi Biryani', '#FDF4EC', '#C2410C', '🍛'),
    alt: 'Traditional steamed mutton kacchi biryani platter',
  },
  {
    title: 'Chicken Tikka Platter',
    keywords: ['tikka', 'kebab', 'grill', 'chicken', 'bbq'],
    category: 'Grill & Kebabs',
    url: makeFoodSvgDataUrl('Chicken Tikka', '#FEF2F2', '#B91C1C', '🍗'),
    alt: 'Chargrilled spiced chicken tikka skewers',
  },
  {
    title: 'Classic Smash Burger',
    keywords: ['burger', 'beef', 'cheese', 'fastfood', 'bun'],
    category: 'Burgers & Sandwiches',
    url: makeFoodSvgDataUrl('Smash Burger', '#FFFBEB', '#B45309', '🍔'),
    alt: 'Double patty smash burger with melted cheddar',
  },
  {
    title: 'Wood-Fired Margherita Pizza',
    keywords: ['pizza', 'margherita', 'cheese', 'italian'],
    category: 'Pizza',
    url: makeFoodSvgDataUrl('Margherita Pizza', '#FEF2F2', '#DC2626', '🍕'),
    alt: 'Artisan wood-fired pizza with fresh basil',
  },
  {
    title: 'Crispy Chicken Wings',
    keywords: ['wings', 'starter', 'appetizer', 'crispy', 'chicken'],
    category: 'Starters',
    url: makeFoodSvgDataUrl('Crispy Wings', '#FFF7ED', '#EA580C', '🍖'),
    alt: 'Golden glazed crispy chicken wings',
  },
  {
    title: 'Iced Caramel Latte',
    keywords: ['coffee', 'latte', 'espresso', 'iced', 'drink', 'beverage'],
    category: 'Beverages',
    url: makeFoodSvgDataUrl('Iced Latte', '#F5F5F4', '#78350F', '🥤'),
    alt: 'Chilled espresso latte with caramel drizzle',
  },
  {
    title: 'Mango Mint Lassi',
    keywords: ['lassi', 'mango', 'juice', 'shake', 'drink'],
    category: 'Beverages',
    url: makeFoodSvgDataUrl('Mango Lassi', '#FEFCE8', '#CA8A04', '🥭'),
    alt: 'Fresh yogurt mango lassi with mint garnish',
  },
  {
    title: 'Warm Chocolate Lava Cake',
    keywords: ['cake', 'chocolate', 'dessert', 'sweet', 'brownie'],
    category: 'Desserts',
    url: makeFoodSvgDataUrl('Lava Cake', '#FAF5FF', '#6B21A8', '🍰'),
    alt: 'Molten chocolate cake with vanilla cream',
  },
  {
    title: 'Artisan Croissant',
    keywords: ['croissant', 'pastry', 'bakery', 'breakfast'],
    category: 'Bakery',
    url: makeFoodSvgDataUrl('Butter Croissant', '#FFFBEB', '#D97706', '🥐'),
    alt: 'Flaky golden French butter croissant',
  },
  {
    title: 'Fresh Garden Caesar Salad',
    keywords: ['salad', 'greens', 'healthy', 'bowl'],
    category: 'Starters',
    url: makeFoodSvgDataUrl('Caesar Salad', '#F0FDF4', '#15803D', '🥗'),
    alt: 'Crisp romaine lettuce with parmesan and croutons',
  },
];

export async function ensureSeeded(): Promise<void> {
  // 1. Ensure permissions & system role templates always exist
  for (const perm of SYSTEM_PERMISSIONS) {
    await rawQuery(
      `INSERT INTO permissions (code, category, description)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO UPDATE SET category = EXCLUDED.category, description = EXCLUDED.description`,
      [perm.code, perm.category, perm.description]
    );
  }

  for (const [roleCode, permCodes] of Object.entries(ROLE_PERMISSION_MATRIX)) {
    const roleName = roleCode.charAt(0).toUpperCase() + roleCode.slice(1);
    const { rows: existingRole } = await rawQuery<{ id: string }>(
      `SELECT id FROM roles WHERE restaurant_id IS NULL AND code = $1`,
      [roleCode]
    );
    let roleId: string;
    if (existingRole.length > 0) {
      roleId = existingRole[0].id;
    } else {
      const { rows: inserted } = await rawQuery<{ id: string }>(
        `INSERT INTO roles (restaurant_id, code, name, is_system) VALUES (NULL, $1, $2, TRUE) RETURNING id`,
        [roleCode, roleName]
      );
      roleId = inserted[0].id;
    }
    for (const pCode of permCodes) {
      await rawQuery(
        `INSERT INTO role_permissions (role_id, permission_id)
         SELECT $1, id FROM permissions WHERE code = $2
         ON CONFLICT DO NOTHING`,
        [roleId, pCode]
      );
    }
  }

  // 2. Ensure subscription plans exist
  const { rows: existingPlans } = await rawQuery<{ count: string }>(`SELECT COUNT(*)::text AS count FROM subscription_plans`);
  let starterVersionId = '';
  let proVersionId = '';

  if (Number(existingPlans[0]?.count ?? 0) === 0) {
    const plans = [
      {
        code: 'starter',
        name: 'Starter',
        description: 'For cafés and compact single-hall restaurants starting QR ordering.',
        monthly: 149900, // ৳1,499
        yearly: 1499000,
        trial: 14,
        tier: 'email',
        sort: 1,
        limits: { tables: 12, branches: 1, staff: 8, items: 60, orders: 2000, storage: 512 },
        features: { kds: true, custom_themes: false, loyalty: false, analytics_advanced: false, online_payments: true, inventory: false },
      },
      {
        code: 'growth',
        name: 'Growth',
        description: 'Full KDS, custom brand themes, coupons, and daily closing reports.',
        monthly: 349900, // ৳3,499
        yearly: 3499000,
        trial: 14,
        tier: 'priority',
        sort: 2,
        limits: { tables: 35, branches: 2, staff: 25, items: 250, orders: 10000, storage: 2048 },
        features: { kds: true, custom_themes: true, loyalty: true, analytics_advanced: true, online_payments: true, inventory: true },
      },
      {
        code: 'pro',
        name: 'Pro Enterprise',
        description: 'High-volume multi-station restaurants with unlimited workflows and full BI.',
        monthly: 699900, // ৳6,999
        yearly: 6999000,
        trial: 30,
        tier: 'dedicated',
        sort: 3,
        limits: { tables: 120, branches: 10, staff: 100, items: 1000, orders: 50000, storage: 10240 },
        features: { kds: true, custom_themes: true, loyalty: true, analytics_advanced: true, online_payments: true, inventory: true, reservations: true },
      },
    ];

    for (const p of plans) {
      const { rows: [planRow] } = await rawQuery<{ id: string }>(
        `INSERT INTO subscription_plans (code, name, description, monthly_price_poisha, yearly_price_poisha, trial_days, support_tier, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [p.code, p.name, p.description, p.monthly, p.yearly, p.trial, p.tier, p.sort]
      );
      const { rows: [verRow] } = await rawQuery<{ id: string }>(
        `INSERT INTO plan_versions (plan_id, version_number, monthly_price_poisha, yearly_price_poisha, is_current)
         VALUES ($1, 1, $2, $3, TRUE) RETURNING id`,
        [planRow.id, p.monthly, p.yearly]
      );
      await rawQuery(
        `INSERT INTO plan_entitlements (plan_version_id, max_tables, max_branches, max_staff, max_menu_items, monthly_order_limit, storage_mb, features)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [verRow.id, p.limits.tables, p.limits.branches, p.limits.staff, p.limits.items, p.limits.orders, p.limits.storage, JSON.stringify(p.features)]
      );
      if (p.code === 'starter') starterVersionId = verRow.id;
      if (p.code === 'pro') proVersionId = verRow.id;
    }

    await rawQuery(
      `INSERT INTO platform_coupons (code, discount_type, discount_value, max_redemptions, is_active)
       VALUES ('WELCOME50', 'percentage', 50, 100, TRUE) ON CONFLICT DO NOTHING`
    );
  }

  // 3. Seed curated food image assets
  const { rows: imgCount } = await rawQuery<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM food_image_assets WHERE restaurant_id IS NULL`
  );
  if (Number(imgCount[0]?.count ?? 0) === 0) {
    await withPlatformContext(async (db) => {
      for (const img of CURATED_FOOD_IMAGES) {
        await db.query(
          `INSERT INTO food_image_assets (restaurant_id, title, normalized_keywords, category_hint, image_url, source_name, license_type, alt_text, is_approved)
           VALUES (NULL, $1, $2, $3, $4, 'QR Dine Curated Studio', 'platform_licensed', $5, TRUE)`,
          [img.title, img.keywords, img.category, img.url, img.alt]
        );
      }
    });
  }

  // 4. Only seed initial users & demo tenants if users table is empty
  const { rows: userCount } = await rawQuery<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users`);
  if (Number(userCount[0]?.count ?? 0) > 0) return;

  // Production safety: NEVER create demo accounts with well-known passwords in production.
  // Instead, optionally bootstrap one real super admin from environment variables.
  const allowDemoData = env.nodeEnv !== 'production' || process.env.SEED_DEMO_DATA === 'true';
  if (!allowDemoData) {
    const email = (process.env.SUPER_ADMIN_EMAIL ?? '').trim().toLowerCase();
    const password = process.env.SUPER_ADMIN_PASSWORD ?? '';
    if (email && password.length >= 12) {
      const hash = await bcrypt.hash(password, 12);
      const { rows: [u] } = await rawQuery<{ id: string }>(
        `INSERT INTO users (email, password_hash, is_super_admin, is_active, email_verified_at)
         VALUES ($1, $2, TRUE, TRUE, NOW()) RETURNING id`,
        [email, hash]
      );
      await rawQuery(`INSERT INTO user_profiles (user_id, full_name) VALUES ($1, $2)`, [
        u.id,
        process.env.SUPER_ADMIN_NAME?.trim() || 'Platform Super Admin',
      ]);
      console.info('[Seed] Bootstrapped production super admin from SUPER_ADMIN_EMAIL.');
    } else {
      console.warn(
        '[Seed] Production: no users exist and SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD (12+ chars) not set. No super admin created.'
      );
    }
    return;
  }

  if (!proVersionId || !starterVersionId) {
    const { rows: vers } = await rawQuery<{ code: string; id: string }>(
      `SELECT sp.code, pv.id FROM plan_versions pv JOIN subscription_plans sp ON sp.id = pv.plan_id WHERE pv.is_current = TRUE`
    );
    for (const v of vers) {
      if (v.code === 'starter') starterVersionId = v.id;
      if (v.code === 'pro') proVersionId = v.id;
    }
  }

  const adminPass = await bcrypt.hash('Admin@123456', 10);
  const ownerPass = await bcrypt.hash('Owner@123456', 10);
  const staffPass = await bcrypt.hash('Staff@123456', 10);
  const customerPass = await bcrypt.hash('Customer@123456', 10);

  async function createUser(email: string, phone: string, name: string, passwordHash: string, isSuperAdmin = false): Promise<string> {
    const { rows: [u] } = await rawQuery<{ id: string }>(
      `INSERT INTO users (email, phone, password_hash, is_super_admin, is_active) VALUES ($1, $2, $3, $4, TRUE) RETURNING id`,
      [email, phone, passwordHash, isSuperAdmin]
    );
    await rawQuery(`INSERT INTO user_profiles (user_id, full_name) VALUES ($1, $2)`, [u.id, name]);
    return u.id;
  }

  const superAdminId = await createUser('admin@qrdine.app', '+8801700000001', 'Platform Super Admin', adminPass, true);
  const dhakaOwnerId = await createUser('owner@dhakaspice.app', '+8801711000001', 'Tariq Rahman', ownerPass);
  const dhakaManagerId = await createUser('manager@dhakaspice.app', '+8801711000002', 'Nadia Karim', staffPass);
  const dhakaCashierId = await createUser('cashier@dhakaspice.app', '+8801711000003', 'Rashedul Islam', staffPass);
  const dhakaKitchenId = await createUser('kitchen@dhakaspice.app', '+8801711000004', 'Chef Kabir Hossain', staffPass);
  const dhakaWaiterId = await createUser('waiter@dhakaspice.app', '+8801711000005', 'Sajib Mia', staffPass);
  const aromaOwnerId = await createUser('owner@cafearoma.app', '+8801811000001', 'Farhana Tasnim', ownerPass);
  const pendingOwnerId = await createUser('owner@sylhetkitchen.app', '+8801911000001', 'Mahmudul Hasan', ownerPass);
  const demoCustomerId = await createUser('customer@qrdine.app', '+8801611000001', 'Ayman Chowdhury', customerPass);

  // Create Demo Tenant 1: Dhaka Spice House (Pro Plan, Approved)
  const { rows: [dhakaRest] } = await rawQuery<{ id: string }>(
    `INSERT INTO restaurants (slug, name, legal_name, owner_user_id, email, phone, address, city, onboarding_status, operational_status)
     VALUES ('demo-bistro', 'Dhaka Spice House (DEMO)', 'Dhaka Spice Hospitality Ltd.', $1, 'hello@dhakaspice.app', '+8801711000001', 'House 42, Road 11, Banani', 'Dhaka', 'approved', 'open')
     RETURNING id`,
    [dhakaOwnerId]
  );

  await withTenantContext(dhakaRest.id, async (db) => {
    await db.query(
      `INSERT INTO restaurant_settings (restaurant_id, theme_preset, accent_color, background_color, text_color, tax_rate_bps, service_charge_bps, default_prep_minutes)
       VALUES ($1, 'minimal_editorial', '#C2410C', '#FAF8F5', '#18181B', 500, 0, 15)`,
      [dhakaRest.id]
    );
    await db.query(
      `INSERT INTO subscriptions (restaurant_id, plan_version_id, billing_cycle, status, current_period_end)
       VALUES ($1, $2, 'monthly', 'active', NOW() + INTERVAL '30 days')`,
      [dhakaRest.id, proVersionId]
    );

    const memberships = [
      [dhakaOwnerId, 'owner'],
      [dhakaManagerId, 'manager'],
      [dhakaCashierId, 'cashier'],
      [dhakaKitchenId, 'kitchen'],
      [dhakaWaiterId, 'waiter'],
    ];
    for (const [uid, role] of memberships) {
      await db.query(
        `INSERT INTO restaurant_memberships (restaurant_id, user_id, role_code, status) VALUES ($1, $2, $3, 'active')`,
        [dhakaRest.id, uid, role]
      );
    }

    // Kitchen stations
    await db.query(
      `INSERT INTO kitchen_stations (restaurant_id, code, name) VALUES
       ($1, 'kitchen', 'Main Kitchen'),
       ($1, 'grill', 'Charcoal Grill'),
       ($1, 'drinks', 'Beverage Bar')`,
      [dhakaRest.id]
    );

    // Table Zones & Tables + Opaque QR codes
    const { rows: [zMain] } = await db.query<{ id: string }>(
      `INSERT INTO table_zones (restaurant_id, name, sort_order) VALUES ($1, 'Main Dining Hall', 1) RETURNING id`,
      [dhakaRest.id]
    );
    const { rows: [zRoof] } = await db.query<{ id: string }>(
      `INSERT INTO table_zones (restaurant_id, name, sort_order) VALUES ($1, 'Rooftop Terrace', 2) RETURNING id`,
      [dhakaRest.id]
    );

    const tableIds: string[] = [];
    for (let i = 1; i <= 6; i++) {
      const zoneId = i <= 4 ? zMain.id : zRoof.id;
      const shape = i % 3 === 0 ? 'round' : i % 2 === 0 ? 'rectangle' : 'square';
      const seats = i % 3 === 0 ? 6 : 4;
      const { rows: [tbl] } = await db.query<{ id: string }>(
        `INSERT INTO restaurant_tables (restaurant_id, zone_id, table_number, display_name, seats_count, shape, status, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [dhakaRest.id, zoneId, `T${i}`, `Table ${i}`, seats, shape, i === 1 ? 'occupied' : 'available', i]
      );
      tableIds.push(tbl.id);
      await db.query(
        `INSERT INTO table_layout_positions (table_id, restaurant_id, pos_x, pos_y, width, height)
         VALUES ($1, $2, $3, $4, 108, 96)`,
        [tbl.id, dhakaRest.id, 40 + ((i - 1) % 3) * 160, 40 + Math.floor((i - 1) / 3) * 140]
      );
      await db.query(
        `INSERT INTO qr_tokens (restaurant_id, table_id, qr_type, opaque_code, label)
         VALUES ($1, $2, 'table', $3, $4)`,
        [dhakaRest.id, tbl.id, `qr-demo-t${i}`, `Table T${i} QR`]
      );
    }

    // Counter QR
    await db.query(
      `INSERT INTO qr_tokens (restaurant_id, table_id, qr_type, opaque_code, label)
       VALUES ($1, NULL, 'counter', 'qr-demo-counter', 'Takeaway Counter QR')`,
      [dhakaRest.id]
    );

    // Categories & Menu Items
    const catDefs = [
      { name: 'Starters', slug: 'starters', sort: 1 },
      { name: 'Signature Mains', slug: 'signature-mains', sort: 2 },
      { name: 'Grill & Kebabs', slug: 'grill-kebabs', sort: 3 },
      { name: 'Beverages', slug: 'beverages', sort: 4 },
      { name: 'Desserts', slug: 'desserts', sort: 5 },
    ];
    const catMap: Record<string, string> = {};
    for (const c of catDefs) {
      const { rows: [cr] } = await db.query<{ id: string }>(
        `INSERT INTO menu_categories (restaurant_id, name, slug, sort_order) VALUES ($1, $2, $3, $4) RETURNING id`,
        [dhakaRest.id, c.name, c.slug, c.sort]
      );
      catMap[c.slug] = cr.id;
    }

    const { rows: curatedImgs } = await db.query<{ id: string; title: string; image_url: string }>(
      `SELECT id, title, image_url FROM food_image_assets WHERE restaurant_id IS NULL`
    );
    const imgByTitle = (kw: string) => curatedImgs.find((x) => x.title.toLowerCase().includes(kw));

    const itemDefs = [
      {
        cat: 'starters', name: 'Crispy Honey Chili Wings', slug: 'crispy-wings',
        desc: '6 pcs double-fried chicken wings glazed with smoky chili honey and toasted sesame.',
        price: 38000, cost: 18000, prep: 12, station: 'kitchen', spicy: 2, img: imgByTitle('wings'),
        variants: [{ name: '6 pcs', delta: 0, def: true }, { name: '12 pcs', delta: 30000, def: false }],
        addons: [{ name: 'Extra Garlic Mayo', price: 4000 }, { name: 'Ranch Dip', price: 5000 }],
      },
      {
        cat: 'starters', name: 'Garden Caesar Salad', slug: 'caesar-salad',
        desc: 'Crisp romaine lettuce, shaved parmesan, garlic croutons, and house Caesar dressing.',
        price: 32000, cost: 14000, prep: 8, station: 'kitchen', spicy: 0, img: imgByTitle('salad'),
        variants: [{ name: 'Classic Veg', delta: 0, def: true }, { name: 'With Grilled Chicken', delta: 12000, def: false }],
        addons: [{ name: 'Extra Parmesan', price: 6000 }],
      },
      {
        cat: 'signature-mains', name: 'Old Dhaka Mutton Kacchi Biryani', slug: 'kacchi-biryani',
        desc: 'Slow-cooked tender mutton layered with aromatic chinigura rice, saffron, and aloo.',
        price: 52000, cost: 28000, prep: 18, station: 'kitchen', spicy: 1, img: imgByTitle('biryani'),
        variants: [{ name: 'Single Platter', delta: 0, def: true }, { name: 'Royal Platter (2 Pax)', delta: 46000, def: false }],
        addons: [{ name: 'Borhani Glass', price: 7000 }, { name: 'Jali Kabab', price: 9000 }, { name: 'Boiled Egg', price: 3000 }],
      },
      {
        cat: 'signature-mains', name: 'Double Smash Beef Burger', slug: 'smash-burger',
        desc: 'Two seared beef patties, aged cheddar, caramelized onions, and house sauce on brioche.',
        price: 46000, cost: 22000, prep: 14, station: 'grill', spicy: 1, img: imgByTitle('burger'),
        variants: [{ name: 'Burger Only', delta: 0, def: true }, { name: 'Combo + Fries & Drink', delta: 15000, def: false }],
        addons: [{ name: 'Extra Cheddar Slice', price: 5000 }, { name: 'Crispy Beef Bacon', price: 9000 }],
      },
      {
        cat: 'grill-kebabs', name: 'Charcoal Chicken Tikka Platter', slug: 'chicken-tikka',
        desc: 'Smoky yogurt-marinated quarter chicken roasted over charcoal with naan & mint chutney.',
        price: 42000, cost: 20000, prep: 20, station: 'grill', spicy: 2, img: imgByTitle('tikka'),
        variants: [{ name: 'Quarter Leg', delta: 0, def: true }, { name: 'Half Chicken', delta: 34000, def: false }],
        addons: [{ name: 'Butter Naan', price: 5500 }, { name: 'Garlic Naan', price: 6500 }],
      },
      {
        cat: 'beverages', name: 'Fresh Mango Mint Lassi', slug: 'mango-lassi',
        desc: 'Thick sweet yogurt blended with ripe Rajshahi mango pulp and fresh mint.',
        price: 18000, cost: 7000, prep: 5, station: 'drinks', spicy: 0, img: imgByTitle('lassi'),
        variants: [{ name: 'Regular 350ml', delta: 0, def: true }, { name: 'Tall 500ml', delta: 6000, def: false }],
        addons: [{ name: 'Chia Seeds', price: 3000 }],
      },
      {
        cat: 'beverages', name: 'Iced Caramel Espresso Latte', slug: 'iced-caramel-latte',
        desc: 'Double-shot medium roast espresso poured over chilled milk and salted caramel.',
        price: 24000, cost: 8500, prep: 6, station: 'drinks', spicy: 0, img: imgByTitle('latte'),
        variants: [{ name: 'Regular', delta: 0, def: true }, { name: 'Large', delta: 7000, def: false }],
        addons: [{ name: 'Extra Espresso Shot', price: 6000 }, { name: 'Oat Milk', price: 8000 }],
      },
      {
        cat: 'desserts', name: 'Warm Chocolate Lava Cake', slug: 'chocolate-lava-cake',
        desc: 'Baked-to-order dark chocolate sponge with a molten fudge center.',
        price: 29000, cost: 11000, prep: 12, station: 'kitchen', spicy: 0, img: imgByTitle('lava'),
        variants: [{ name: 'Single', delta: 0, def: true }],
        addons: [{ name: 'Vanilla Bean Scoop', price: 8000 }],
      },
    ];

    const insertedItems: Array<{ id: string; name: string; price: number; cost: number; station: string }> = [];
    for (let idx = 0; idx < itemDefs.length; idx++) {
      const it = itemDefs[idx];
      const { rows: [mi] } = await db.query<{ id: string }>(
        `INSERT INTO menu_items (restaurant_id, category_id, name, slug, description, price_poisha, cost_poisha, image_url, image_asset_id, image_approved_by, availability_status, preparation_minutes, station_code, dietary_labels, spicy_level, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'in_stock', $11, $12, $13, $14, $15) RETURNING id`,
        [dhakaRest.id, catMap[it.cat], it.name, it.slug, it.desc, it.price, it.cost, it.img?.image_url ?? null, it.img?.id ?? null, dhakaOwnerId, it.prep, it.station, ['halal'], it.spicy, idx + 1]
      );
      insertedItems.push({ id: mi.id, name: it.name, price: it.price, cost: it.cost, station: it.station });
      for (let vIdx = 0; vIdx < it.variants.length; vIdx++) {
        const v = it.variants[vIdx];
        await db.query(
          `INSERT INTO item_variants (restaurant_id, menu_item_id, name, price_delta_poisha, is_default, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [dhakaRest.id, mi.id, v.name, v.delta, v.def, vIdx]
        );
      }
      for (let aIdx = 0; aIdx < it.addons.length; aIdx++) {
        const a = it.addons[aIdx];
        await db.query(
          `INSERT INTO item_addons (restaurant_id, menu_item_id, name, price_poisha, sort_order)
           VALUES ($1, $2, $3, $4, $5)`,
          [dhakaRest.id, mi.id, a.name, a.price, aIdx]
        );
      }
      await db.query(
        `INSERT INTO inventory_items (restaurant_id, linked_menu_item_id, name, unit, current_stock, min_threshold, unit_cost_poisha)
         VALUES ($1, $2, $3, 'portions', 45, 8, $4)`,
        [dhakaRest.id, mi.id, it.name, it.cost]
      );
    }

    // Active loyalty program & sample coupon
    await db.query(
      `INSERT INTO loyalty_programs (restaurant_id, is_active, earn_mode, points_per_100_bdt, point_value_poisha, min_redeem_points)
       VALUES ($1, TRUE, 'spend', 10, 100, 50)`,
      [dhakaRest.id]
    );
    await db.query(
      `INSERT INTO restaurant_coupons (restaurant_id, code, title, discount_type, discount_value, max_discount_poisha, min_order_poisha, is_active)
       VALUES ($1, 'SPICE15', '15% Off Signature Order', 'percentage', 15, 25000, 40000, TRUE)`,
      [dhakaRest.id]
    );

    // Seed real orders + ledger entries for today's business date so KDS, Order Board & Analytics have genuine data
    const bDate = getBusinessDate('Asia/Dhaka', 4);
    await db.query(
      `INSERT INTO order_sequences (restaurant_id, business_date, last_seq) VALUES ($1, $2, 103)`,
      [dhakaRest.id, bDate]
    );

    const seedOrders = [
      { token: '101', status: 'completed', payStatus: 'paid', payMethod: 'cash', source: 'table_qr', tableIdx: 0, itemIdx: 2, qty: 2 },
      { token: '102', status: 'preparing', payStatus: 'paid', payMethod: 'online', source: 'table_qr', tableIdx: 0, itemIdx: 3, qty: 1 },
      { token: '103', status: 'accepted', payStatus: 'pending', payMethod: 'cash', source: 'counter_qr', tableIdx: null, itemIdx: 0, qty: 1 },
    ];

    for (const so of seedOrders) {
      const item = insertedItems[so.itemIdx];
      const subtotal = item.price * so.qty;
      const tax = Math.round(subtotal * 0.05);
      const total = subtotal + tax;
      const { rows: [ord] } = await db.query<{ id: string }>(
        `INSERT INTO orders (restaurant_id, table_id, customer_user_id, order_source, token_number, business_date, status, payment_status, payment_method, subtotal_poisha, tax_poisha, total_poisha, estimated_prep_minutes, estimated_ready_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 18, NOW() + INTERVAL '15 minutes') RETURNING id`,
        [dhakaRest.id, so.tableIdx !== null ? tableIds[so.tableIdx] : null, demoCustomerId, so.source, so.token, bDate, so.status, so.payStatus, so.payMethod, subtotal, tax, total]
      );
      await db.query(
        `INSERT INTO order_items (restaurant_id, order_id, menu_item_id, item_name_snapshot, unit_price_poisha, unit_cost_poisha, quantity, line_total_poisha, station_code, item_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [dhakaRest.id, ord.id, item.id, item.name, item.price, item.cost, so.qty, subtotal, item.station, so.status === 'completed' ? 'ready' : 'pending']
      );
      const { rows: [pay] } = await db.query<{ id: string }>(
        `INSERT INTO payments (restaurant_id, order_id, amount_poisha, method, provider, status, paid_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [dhakaRest.id, ord.id, total, so.payMethod, so.payMethod === 'online' ? 'sslcommerz' : 'counter', so.payStatus, so.payStatus === 'paid' ? new Date() : null]
      );
      if (so.payStatus === 'paid') {
        await db.query(
          `INSERT INTO payment_ledger_entries (restaurant_id, order_id, payment_id, entry_type, amount_poisha, method, actor_user_id, business_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [dhakaRest.id, ord.id, pay.id, so.payMethod === 'online' ? 'sale_online' : 'sale_cash', total, so.payMethod, dhakaCashierId, bDate]
        );
      }
      await db.query(
        `INSERT INTO order_access_tokens (restaurant_id, order_id, token_hash) VALUES ($1, $2, $3)`,
        [dhakaRest.id, ord.id, hmacSha256(env.orderTokenSecret, `demo-order-${so.token}`)]
      );
    }
  });

  // Create Tenant 2: Aroma Cafe & Roastery (Starter Plan, Approved)
  const { rows: [aromaRest] } = await rawQuery<{ id: string }>(
    `INSERT INTO restaurants (slug, name, legal_name, owner_user_id, email, phone, address, city, onboarding_status, operational_status)
     VALUES ('cafe-aroma', 'Aroma Café & Roastery', 'Aroma Coffee Ltd.', $1, 'hello@cafearoma.app', '+8801811000001', '27 Satmasjid Road, Dhanmondi', 'Dhaka', 'approved', 'open')
     RETURNING id`,
    [aromaOwnerId]
  );

  await withTenantContext(aromaRest.id, async (db) => {
    await db.query(
      `INSERT INTO restaurant_settings (restaurant_id, theme_preset, accent_color, background_color, text_color, tax_rate_bps)
       VALUES ($1, 'cafe_modern', '#78350F', '#FAF7F2', '#1C1917', 0)`,
      [aromaRest.id]
    );
    await db.query(
      `INSERT INTO subscriptions (restaurant_id, plan_version_id, billing_cycle, status, current_period_end)
       VALUES ($1, $2, 'monthly', 'trial', NOW() + INTERVAL '14 days')`,
      [aromaRest.id, starterVersionId]
    );
    await db.query(
      `INSERT INTO restaurant_memberships (restaurant_id, user_id, role_code, status) VALUES ($1, $2, 'owner', 'active')`,
      [aromaRest.id, aromaOwnerId]
    );
    const { rows: [tbl1] } = await db.query<{ id: string }>(
      `INSERT INTO restaurant_tables (restaurant_id, table_number, display_name, seats_count, shape) VALUES ($1, 'A1', 'Window Table A1', 2, 'round') RETURNING id`,
      [aromaRest.id]
    );
    await db.query(
      `INSERT INTO qr_tokens (restaurant_id, table_id, qr_type, opaque_code, label) VALUES ($1, $2, 'table', 'qr-aroma-t1', 'Table A1 QR')`,
      [aromaRest.id, tbl1.id]
    );
    const { rows: [cat] } = await db.query<{ id: string }>(
      `INSERT INTO menu_categories (restaurant_id, name, slug, sort_order) VALUES ($1, 'Espresso & Bakery', 'espresso-bakery', 1) RETURNING id`,
      [aromaRest.id]
    );
    const { rows: imgs } = await db.query<{ id: string; title: string; image_url: string }>(
      `SELECT id, title, image_url FROM food_image_assets WHERE restaurant_id IS NULL`
    );
    const latteImg = imgs.find((x) => x.title.toLowerCase().includes('latte'));
    const croisImg = imgs.find((x) => x.title.toLowerCase().includes('croissant'));
    await db.query(
      `INSERT INTO menu_items (restaurant_id, category_id, name, slug, description, price_poisha, image_url, image_asset_id, image_approved_by, preparation_minutes, station_code)
       VALUES ($1, $2, 'Single Origin Flat White', 'flat-white', 'Velvety microfoam over double-shot Sylhet highland blend.', 26000, $3, $4, $5, 5, 'drinks'),
              ($1, $2, 'French Butter Croissant', 'butter-croissant', 'Flaky, laminated 24-hour fermented butter pastry.', 21000, $6, $7, $5, 4, 'kitchen')`,
      [aromaRest.id, cat.id, latteImg?.image_url ?? null, latteImg?.id ?? null, aromaOwnerId, croisImg?.image_url ?? null, croisImg?.id ?? null]
    );
  });

  // Create Tenant 3: Pending Onboarding Application for Super Admin Verification Queue
  const { rows: [pendingRest] } = await rawQuery<{ id: string }>(
    `INSERT INTO restaurants (slug, name, legal_name, owner_user_id, email, phone, address, city, onboarding_status, operational_status)
     VALUES ('sylhet-kitchen', 'Sylhet Heritage Kitchen', 'Sylhet Culinary Co.', $1, 'owner@sylhetkitchen.app', '+8801911000001', 'Zindabazar Main Road', 'Sylhet', 'pending_verification', 'open')
     RETURNING id`,
    [pendingOwnerId]
  );

  await withTenantContext(pendingRest.id, async (db) => {
    await db.query(`INSERT INTO restaurant_settings (restaurant_id) VALUES ($1)`, [pendingRest.id]);
    await db.query(
      `INSERT INTO subscriptions (restaurant_id, plan_version_id, billing_cycle, status) VALUES ($1, $2, 'monthly', 'trial')`,
      [pendingRest.id, starterVersionId]
    );
    await db.query(
      `INSERT INTO restaurant_memberships (restaurant_id, user_id, role_code, status) VALUES ($1, $2, 'owner', 'active')`,
      [pendingRest.id, pendingOwnerId]
    );
  });

  await withPlatformContext(async (db) => {
    await db.query(
      `INSERT INTO audit_logs (actor_user_id, actor_role, action, entity_type, entity_id, reason)
       VALUES ($1, 'system', 'seed.initial', 'platform', 'bootstrap', 'Initial demo & system catalog seeded')`,
      [superAdminId]
    );
  });
}
