import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const days = Math.min(365, Math.max(7, Number(req.nextUrl.searchParams.get('days') ?? 30) || 30));
    const exportCsv = req.nextUrl.searchParams.get('export') === 'csv';

    const data = await withPlatformContext(async (db) => {
      const { rows: [payKpi] } = await db.query<{
        collected_gross_poisha: string;
        refunded_poisha: string;
        pending_order_dues_poisha: string;
        failed_payments_poisha: string;
        paid_count: string;
        failed_count: string;
        pending_count: string;
        reconciliation_count: string;
      }>(
        `SELECT
           COALESCE(SUM(CASE WHEN status IN ('paid','partially_refunded','refunded') THEN amount_poisha ELSE 0 END), 0)::text AS collected_gross_poisha,
           COALESCE(SUM(refunded_amount_poisha), 0)::text AS refunded_poisha,
           COALESCE(SUM(CASE WHEN status IN ('pending','initiated') THEN amount_poisha ELSE 0 END), 0)::text AS pending_order_dues_poisha,
           COALESCE(SUM(CASE WHEN status = 'failed' THEN amount_poisha ELSE 0 END), 0)::text AS failed_payments_poisha,
           COUNT(*) FILTER (WHERE status IN ('paid','partially_refunded','refunded'))::text AS paid_count,
           COUNT(*) FILTER (WHERE status = 'failed')::text AS failed_count,
           COUNT(*) FILTER (WHERE status IN ('pending','initiated'))::text AS pending_count,
           COUNT(*) FILTER (WHERE needs_reconciliation = TRUE)::text AS reconciliation_count
         FROM payments
         WHERE created_at >= NOW() - make_interval(days => $1::int)`,
        [days]
      );

      const { rows: [invKpi] } = await db.query<{
        sub_paid_poisha: string;
        sub_open_dues_poisha: string;
        sub_failed_poisha: string;
        overdue_invoices_count: string;
      }>(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'paid' THEN total_poisha ELSE 0 END), 0)::text AS sub_paid_poisha,
           COALESCE(SUM(CASE WHEN status = 'open' THEN total_poisha ELSE 0 END), 0)::text AS sub_open_dues_poisha,
           COALESCE(SUM(CASE WHEN status = 'failed' THEN total_poisha ELSE 0 END), 0)::text AS sub_failed_poisha,
           COUNT(*) FILTER (WHERE status IN ('open','failed') AND due_date < NOW())::text AS overdue_invoices_count
         FROM invoices`
      );

      const { rows: [mrrRow] } = await db.query<{ mrr_poisha: string }>(`
        SELECT COALESCE(SUM(
          CASE WHEN s.status IN ('active','past_due','grace') AND s.is_comp = FALSE
            THEN CASE WHEN s.billing_cycle = 'yearly' THEN pv.yearly_price_poisha / 12 ELSE pv.monthly_price_poisha END
            ELSE 0
          END
        ), 0)::text AS mrr_poisha
        FROM subscriptions s
        JOIN plan_versions pv ON pv.id = s.plan_version_id
      `);

      const { rows: dailyTrend } = await db.query<{
        date: string;
        order_collected_poisha: string;
        refunded_poisha: string;
        subscription_poisha: string;
        tx_count: number;
      }>(
        `WITH dates AS (
           SELECT DATE(created_at)::text AS d,
                  COALESCE(SUM(CASE WHEN status IN ('paid','partially_refunded','refunded') THEN amount_poisha ELSE 0 END), 0) AS order_col,
                  COALESCE(SUM(refunded_amount_poisha), 0) AS ref_amt,
                  COUNT(*)::int AS cnt
           FROM payments
           WHERE created_at >= NOW() - make_interval(days => $1::int)
           GROUP BY DATE(created_at)
         ),
         invs AS (
           SELECT DATE(created_at)::text AS d,
                  COALESCE(SUM(CASE WHEN status = 'paid' THEN total_poisha ELSE 0 END), 0) AS sub_amt
           FROM invoices
           WHERE created_at >= NOW() - make_interval(days => $1::int)
           GROUP BY DATE(created_at)
         )
         SELECT COALESCE(dates.d, invs.d) AS date,
                COALESCE(dates.order_col, 0)::text AS order_collected_poisha,
                COALESCE(dates.ref_amt, 0)::text AS refunded_poisha,
                COALESCE(invs.sub_amt, 0)::text AS subscription_poisha,
                COALESCE(dates.cnt, 0)::int AS tx_count
         FROM dates
         FULL OUTER JOIN invs ON invs.d = dates.d
         ORDER BY date ASC`,
        [days]
      );

      const { rows: planBreakdown } = await db.query(
        `SELECT sp.code AS plan_code, sp.name AS plan_name,
                COUNT(DISTINCT s.id)::int AS subscriber_count,
                COALESCE(SUM(CASE WHEN inv.status = 'paid' THEN inv.total_poisha ELSE 0 END), 0)::bigint AS subscription_revenue_poisha,
                COALESCE((
                  SELECT SUM(p.amount_poisha - p.refunded_amount_poisha)
                  FROM payments p
                  JOIN subscriptions s2 ON s2.restaurant_id = p.restaurant_id
                  JOIN plan_versions pv2 ON pv2.id = s2.plan_version_id
                  WHERE pv2.plan_id = sp.id AND p.status IN ('paid','partially_refunded','refunded')
                    AND p.created_at >= NOW() - make_interval(days => $1::int)
                ), 0)::bigint AS order_revenue_poisha
         FROM subscription_plans sp
         LEFT JOIN plan_versions pv ON pv.plan_id = sp.id
         LEFT JOIN subscriptions s ON s.plan_version_id = pv.id
         LEFT JOIN invoices inv ON inv.subscription_id = s.id AND inv.created_at >= NOW() - make_interval(days => $1::int)
         GROUP BY sp.id, sp.code, sp.name, sp.sort_order
         ORDER BY sp.sort_order ASC`,
        [days]
      );

      const { rows: restaurantBreakdown } = await db.query(
        `SELECT r.id, r.name, r.slug, r.onboarding_status,
                COALESCE(SUM(CASE WHEN p.status IN ('paid','partially_refunded','refunded') THEN p.amount_poisha ELSE 0 END), 0)::bigint AS collected_poisha,
                COALESCE(SUM(p.refunded_amount_poisha), 0)::bigint AS refunded_poisha,
                COALESCE(SUM(CASE WHEN p.status IN ('pending','initiated') THEN p.amount_poisha ELSE 0 END), 0)::bigint AS outstanding_order_poisha,
                COALESCE((SELECT SUM(inv.total_poisha) FROM invoices inv WHERE inv.restaurant_id = r.id AND inv.status IN ('open','failed')), 0)::bigint AS outstanding_invoice_poisha,
                COUNT(p.id) FILTER (WHERE p.status = 'failed')::int AS failed_count,
                COUNT(p.id)::int AS total_payments
         FROM restaurants r
         LEFT JOIN payments p ON p.restaurant_id = r.id AND p.created_at >= NOW() - make_interval(days => $1::int)
         GROUP BY r.id, r.name, r.slug, r.onboarding_status
         ORDER BY collected_poisha DESC, r.created_at DESC
         LIMIT 50`,
        [days]
      );

      const collectedGrossPoisha = Number(payKpi.collected_gross_poisha);
      const totalRefundsPoisha = Number(payKpi.refunded_poisha);
      const subscriptionRevenuePoisha = Number(invKpi.sub_paid_poisha);
      const totalRevenuePoisha = collectedGrossPoisha + subscriptionRevenuePoisha;
      const netRevenuePoisha = totalRevenuePoisha - totalRefundsPoisha;
      const outstandingDuesPoisha =
        Number(payKpi.pending_order_dues_poisha) +
        Number(invKpi.sub_open_dues_poisha) +
        Number(invKpi.sub_failed_poisha);
      const paidCount = Number(payKpi.paid_count);
      const failedCount = Number(payKpi.failed_count);
      const mrrPoisha = Number(mrrRow.mrr_poisha);

      return {
        periodDays: days,
        kpis: {
          totalRevenuePoisha,
          collectedRevenuePoisha: collectedGrossPoisha,
          netRevenuePoisha,
          subscriptionRevenuePoisha,
          outstandingDuesPoisha,
          totalRefundsPoisha,
          failedPaymentsPoisha: Number(payKpi.failed_payments_poisha),
          failedPaymentsCount: failedCount,
          paidCount,
          pendingCount: Number(payKpi.pending_count),
          reconciliationCount: Number(payKpi.reconciliation_count),
          overdueInvoicesCount: Number(invKpi.overdue_invoices_count),
          paymentSuccessRatePct:
            paidCount + failedCount > 0 ? Math.round((paidCount / (paidCount + failedCount)) * 1000) / 10 : 100,
          mrrPoisha,
          arrPoisha: mrrPoisha * 12,
        },
        dailyTrend: dailyTrend.map((d) => ({
          date: d.date,
          orderCollectedBdt: Number(d.order_collected_poisha) / 100,
          subscriptionBdt: Number(d.subscription_poisha) / 100,
          refundedBdt: Number(d.refunded_poisha) / 100,
          orderCollectedPoisha: Number(d.order_collected_poisha),
          subscriptionPoisha: Number(d.subscription_poisha),
          refundedPoisha: Number(d.refunded_poisha),
          txCount: d.tx_count,
        })),
        planBreakdown,
        restaurantBreakdown,
      };
    });

    if (exportCsv) {
      const lines = [
        'Date,OrderCollected(BDT),SubscriptionInvoices(BDT),Refunded(BDT),Transactions',
        ...data.dailyTrend.map(
          (d) =>
            `${d.date},${(d.orderCollectedPoisha / 100).toFixed(2)},${(d.subscriptionPoisha / 100).toFixed(2)},${(d.refundedPoisha / 100).toFixed(2)},${d.txCount}`
        ),
      ];
      return new NextResponse(lines.join('\n'), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="qrdine-finance-${days}d.csv"`,
        },
      });
    }

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
