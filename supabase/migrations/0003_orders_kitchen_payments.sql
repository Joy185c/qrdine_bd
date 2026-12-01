-- ============================================================================
-- Migration 0003: Orders, Sessions, KDS, Payments, Refunds & Idempotency
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Guest Sessions & Service Requests
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS guest_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  table_id UUID REFERENCES restaurant_tables(id) ON DELETE SET NULL,
  table_session_id UUID REFERENCES table_sessions(id) ON DELETE SET NULL,
  customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  session_token_hash TEXT NOT NULL UNIQUE, -- HMAC-SHA256 of opaque guest session token
  channel TEXT NOT NULL DEFAULT 'table_qr' CHECK (channel IN ('table_qr', 'counter_qr', 'manual')),
  display_label TEXT,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '12 hours'),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_guest_sessions_rest ON guest_sessions(restaurant_id, expires_at);

CREATE TABLE IF NOT EXISTS service_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  table_id UUID REFERENCES restaurant_tables(id) ON DELETE SET NULL,
  guest_session_id UUID REFERENCES guest_sessions(id) ON DELETE SET NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('call_waiter', 'water', 'bill', 'cutlery', 'other')),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_requests_rest ON service_requests(restaurant_id, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- Orders, Order Sequences, Snapshots, Access Tokens, Status History
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_sequences (
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  business_date DATE NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 100,
  PRIMARY KEY (restaurant_id, business_date)
);

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  table_id UUID REFERENCES restaurant_tables(id) ON DELETE SET NULL,
  table_session_id UUID REFERENCES table_sessions(id) ON DELETE SET NULL,
  guest_session_id UUID REFERENCES guest_sessions(id) ON DELETE SET NULL,
  customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL, -- staff if manual
  order_source TEXT NOT NULL CHECK (order_source IN ('table_qr', 'counter_qr', 'staff_pos', 'takeaway')),
  token_number TEXT NOT NULL, -- e.g. '101', '102' (human friendly, NOT auth!)
  business_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN (
      'submitted', 'awaiting_verification', 'accepted',
      'preparing', 'delayed', 'ready', 'collected', 'completed',
      'rejected', 'cancelled'
    )),
  payment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN (
      'pending', 'initiated', 'paid', 'failed', 'cancelled',
      'refunded', 'partially_refunded', 'disputed'
    )),
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'online', 'pay_after_meal')),
  serving_mode TEXT NOT NULL DEFAULT 'self_pickup'
    CHECK (serving_mode IN ('self_pickup', 'dine_in_serve')),
  priority INTEGER NOT NULL DEFAULT 0, -- 0=normal, 1=expedite, 2=urgent (manager restricted)
  customer_name TEXT,
  customer_phone TEXT,
  notes TEXT,
  coupon_code TEXT,
  subtotal_poisha BIGINT NOT NULL DEFAULT 0,
  discount_poisha BIGINT NOT NULL DEFAULT 0,
  tax_poisha BIGINT NOT NULL DEFAULT 0,
  service_charge_poisha BIGINT NOT NULL DEFAULT 0,
  total_poisha BIGINT NOT NULL DEFAULT 0 CHECK (total_poisha >= 0),
  estimated_prep_minutes INTEGER NOT NULL DEFAULT 15,
  estimated_ready_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  preparing_at TIMESTAMPTZ,
  ready_at TIMESTAMPTZ,
  collected_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  cancellation_source TEXT CHECK (cancellation_source IN ('customer', 'staff', 'system')),
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, business_date, token_number),
  UNIQUE (restaurant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_orders_rest_status ON orders(restaurant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_rest_date ON orders(restaurant_id, business_date, token_number);
CREATE INDEX IF NOT EXISTS idx_orders_guest_session ON orders(guest_session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS order_access_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, -- high-entropy signed/hashed credential
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '72 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_access_order ON order_access_tokens(order_id);

CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id UUID REFERENCES menu_items(id) ON DELETE SET NULL,
  -- Immutable Snapshot Fields:
  item_name_snapshot TEXT NOT NULL,
  variant_name_snapshot TEXT,
  unit_price_poisha BIGINT NOT NULL,
  unit_cost_poisha BIGINT,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  modifiers_total_poisha BIGINT NOT NULL DEFAULT 0,
  line_total_poisha BIGINT NOT NULL,
  station_code TEXT NOT NULL DEFAULT 'kitchen',
  item_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (item_status IN ('pending', 'preparing', 'ready', 'cancelled')),
  special_instructions TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(restaurant_id, order_id);

CREATE TABLE IF NOT EXISTS order_item_modifiers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  addon_id UUID REFERENCES item_addons(id) ON DELETE SET NULL,
  modifier_name_snapshot TEXT NOT NULL,
  unit_price_poisha BIGINT NOT NULL DEFAULT 0,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1)
);

CREATE TABLE IF NOT EXISTS order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  changed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_by_role TEXT NOT NULL,
  reason TEXT,
  eta_before TIMESTAMPTZ,
  eta_after TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_status_history(restaurant_id, order_id, created_at);

-- ----------------------------------------------------------------------------
-- Kitchen Display System (KDS)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kitchen_stations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (restaurant_id, code)
);

CREATE TABLE IF NOT EXISTS order_station_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  station_code TEXT NOT NULL DEFAULT 'kitchen',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'preparing', 'ready', 'held')),
  hold_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_station_items_rest ON order_station_items(restaurant_id, station_code, status);

CREATE TABLE IF NOT EXISTS kitchen_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  event_version INTEGER NOT NULL DEFAULT 1,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_kitchen_events_rest_time ON kitchen_events(restaurant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS order_pings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  pinged_by_role TEXT NOT NULL, -- 'customer', 'waiter', 'manager'
  pinged_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT 'Customer checking order status',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'acknowledged', 'dismissed')),
  acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_pings_rest ON order_pings(restaurant_id, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- Payments, Transactions, Webhooks, Cash Verification, Refunds, Ledger
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount_poisha BIGINT NOT NULL CHECK (amount_poisha >= 0),
  currency TEXT NOT NULL DEFAULT 'BDT',
  method TEXT NOT NULL CHECK (method IN ('cash', 'online', 'card_pos', 'mfs')),
  provider TEXT NOT NULL DEFAULT 'counter', -- 'counter', 'sslcommerz'
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'initiated', 'paid', 'failed', 'cancelled', 'refunded', 'partially_refunded', 'disputed')),
  refunded_amount_poisha BIGINT NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  needs_reconciliation BOOLEAN NOT NULL DEFAULT FALSE,
  reconciliation_note TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(restaurant_id, order_id);
CREATE INDEX IF NOT EXISTS idx_payments_recon ON payments(restaurant_id, needs_reconciliation) WHERE needs_reconciliation = TRUE;

CREATE TABLE IF NOT EXISTS payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  gateway_name TEXT NOT NULL,
  gateway_tran_id TEXT NOT NULL UNIQUE,
  gateway_val_id TEXT,
  session_key TEXT,
  amount_poisha BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'BDT',
  status TEXT NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated', 'validated', 'failed', 'cancelled')),
  raw_response JSONB,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  processing_status TEXT NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received', 'processed', 'ignored', 'failed')),
  error_message TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, external_event_id)
);

CREATE TABLE IF NOT EXISTS cash_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  verified_by_user_id UUID NOT NULL REFERENCES users(id),
  received_amount_poisha BIGINT NOT NULL CHECK (received_amount_poisha >= 0),
  change_given_poisha BIGINT NOT NULL DEFAULT 0,
  notes TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  amount_poisha BIGINT NOT NULL CHECK (amount_poisha > 0),
  refund_type TEXT NOT NULL CHECK (refund_type IN ('full', 'partial', 'void')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'approved', 'processing', 'succeeded', 'failed', 'rejected')),
  requested_by_user_id UUID NOT NULL REFERENCES users(id),
  approved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  gateway_refund_ref TEXT,
  idempotency_key TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_refunds_rest ON refunds(restaurant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  refund_id UUID REFERENCES refunds(id) ON DELETE SET NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('sale_cash', 'sale_online', 'refund_cash', 'refund_online', 'adjustment')),
  amount_poisha BIGINT NOT NULL, -- positive for inflow, negative for outflow
  method TEXT NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT,
  business_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ledger_rest_date ON payment_ledger_entries(restaurant_id, business_date);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID REFERENCES restaurants(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER,
  response_body JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  UNIQUE (restaurant_id, scope, key)
);
