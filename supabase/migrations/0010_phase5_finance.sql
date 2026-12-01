-- ============================================================================
-- Migration 0010: Phase 5 Billing, Payments, Invoices & Financial Reconciliation
-- ============================================================================

-- Extend invoices with billing periods, line items, and notes
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS billing_period_start TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS billing_period_end TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS line_items JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS notes TEXT;

CREATE INDEX IF NOT EXISTS idx_invoices_status_due ON invoices(status, due_date);

-- Extend payments with retry tracking, failure reason, and reconciliation audit fields
ALTER TABLE payments ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS last_retry_at TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS failure_reason TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reconciled_at TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reconciled_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_payments_status_created ON payments(status, created_at DESC);

-- Platform-wide financial reconciliation audit runs
CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  total_checked INTEGER NOT NULL DEFAULT 0,
  discrepancy_count INTEGER NOT NULL DEFAULT 0,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_recon_runs_created ON reconciliation_runs(created_at DESC);

ALTER TABLE reconciliation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE reconciliation_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_role_only ON reconciliation_runs;
CREATE POLICY app_role_only ON reconciliation_runs
  FOR ALL TO qrdine_app
  USING (app_is_super_admin())
  WITH CHECK (app_is_super_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON reconciliation_runs TO qrdine_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qrdine_app;
