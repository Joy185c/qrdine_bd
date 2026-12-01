import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTenantAuth } from '@/lib/auth/session';
import { withTenantContext } from '@/lib/db';
import { handleApiError } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['reports.read']);
    const days = Math.min(90, Math.max(1, Number(req.nextUrl.searchParams.get('days') ?? 14) || 14));
    const itemLimit = Math.min(50, Math.max(5, Number(req.nextUrl.searchParams.get('itemLimit') ?? 15) || 15));
    const exportCsv = req.nextUrl.searchParams.get('export') === 'csv';

    if (exportCsv && !ctx.permissions.has('reports.export')) {
      return NextResponse.json({ error: 'Missing reports.export permission' }, { status: 403 });
    }

    const canSeeCost = ctx.permissions.has('reports.cost_view') || ctx.roleCode === 'owner' || ctx.roleCode === 'manager';

    const data = await withTenantContext(ctx.restaurantId, async (db) => {
      const { rows: [summary] } = await db.query<{
        gross_sales_poisha: string;
        discounts_poisha: string;
        refunds_poisha: string;
        order_count: string;
        completed_count: string;
        cancelled_count: string;
        avg_prep_minutes: string;
      }>(
        `SELECT
           COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN total_poisha ELSE 0 END), 0)::text AS gross_sales_poisha,
           COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN discount_poisha ELSE 0 END), 0)::text AS discounts_poisha,
           COALESCE((SELECT SUM(ABS(amount_poisha)) FROM payment_ledger_entries WHERE restaurant_id = $1 AND entry_type IN ('refund_cash','refund_online') AND created_at >= NOW() - make_interval(days => $2::int)), 0)::text AS refunds_poisha,
           COUNT(*)::text AS order_count,
           COUNT(*) FILTER (WHERE status IN ('collected','completed'))::text AS completed_count,
           COUNT(*) FILTER (WHERE status IN ('cancelled','rejected'))::text AS cancelled_count,
           COALESCE(AVG(estimated_prep_minutes), 0)::text AS avg_prep_minutes
         FROM orders
         WHERE restaurant_id = $1 AND created_at >= NOW() - make_interval(days => $2::int)`,
        [ctx.restaurantId, days]
      );

      const { rows: dailyTrend } = await db.query(
        `SELECT business_date::text AS date,
                COUNT(*)::int AS orders,
                COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','rejected') THEN total_poisha ELSE 0 END), 0)::bigint AS revenue_poisha
         FROM orders
         WHERE restaurant_id = $1 AND created_at >= NOW() - make_interval(days => $2::int)
         GROUP BY business_date
         ORDER BY business_date ASC`,
        [ctx.restaurantId, days]
      );

      const { rows: paymentMix } = await db.query(
        `SELECT method, COUNT(*)::int AS count, COALESCE(SUM(amount_poisha), 0)::bigint AS total_poisha
         FROM payment_ledger_entries
         WHERE restaurant_id = $1 AND entry_type IN ('sale_cash','sale_online')
           AND created_at >= NOW() - make_interval(days => $2::int)
         GROUP BY method`,
        [ctx.restaurantId, days]
      );

      const { rows: itemPerformance } = await db.query(
        `SELECT oi.item_name_snapshot AS name,
                SUM(oi.quantity)::int AS qty_sold,
                SUM(oi.line_total_poisha)::bigint AS revenue_poisha,
                ${canSeeCost ? 'COALESCE(SUM(oi.unit_cost_poisha * oi.quantity), 0)::bigint' : 'NULL::bigint'} AS food_cost_poisha,
                COUNT(*) FILTER (WHERE oi.unit_cost_poisha IS NULL)::int AS missing_cost_count
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE oi.restaurant_id = $1 AND o.status NOT IN ('cancelled','rejected')
           AND o.created_at >= NOW() - make_interval(days => $2::int)
         GROUP BY oi.item_name_snapshot
         ORDER BY qty_sold DESC LIMIT $3`,
        [ctx.restaurantId, days, itemLimit]
      );

      const { rows: [expAgg] } = await db.query<{ total_expenses_poisha: string }>(
        `SELECT COALESCE(SUM(amount_poisha), 0)::text AS total_expenses_poisha
         FROM expenses WHERE restaurant_id = $1 AND expense_date >= CURRENT_DATE - $2::int`,
        [ctx.restaurantId, days]
      );

      const grossSales = Number(summary.gross_sales_poisha);
      const refunds = Number(summary.refunds_poisha);
      const netSales = grossSales - refunds;
      const totalFoodCost = canSeeCost
        ? itemPerformance.reduce((acc, r) => acc + Number(r.food_cost_poisha ?? 0), 0)
        : null;
      const totalExpenses = canSeeCost ? Number(expAgg.total_expenses_poisha) : null;
      const hasIncompleteCost = itemPerformance.some((r) => Number(r.missing_cost_count) > 0);

      // Rules-based actionable insights (with explicit data basis!)
      const insights: Array<{ type: string; title: string; detail: string }> = [];
      if (itemPerformance.length >= 2) {
        const top = itemPerformance[0];
        const low = itemPerformance[itemPerformance.length - 1];
        insights.push({
          type: 'menu',
          title: `Top Seller: ${top.name}`,
          detail: `Sold ${top.qty_sold} units over the last ${days} days (${Number(top.revenue_poisha) / 100} BDT).`,
        });
        if (Number(low.qty_sold) <= 2) {
          insights.push({
            type: 'optimization',
            title: `Low Mover: ${low.name}`,
            detail: `Only ${low.qty_sold} unit(s) sold in ${days} days. Consider featuring in a combo or revising pricing.`,
          });
        }
      }
      if (Number(summary.cancelled_count) > 0 && Number(summary.order_count) > 0) {
        const cancelPct = Math.round((Number(summary.cancelled_count) / Number(summary.order_count)) * 100);
        if (cancelPct >= 15) {
          insights.push({
            type: 'operations',
            title: `Elevated Cancellation Rate (${cancelPct}%)`,
            detail: `${summary.cancelled_count} of ${summary.order_count} orders were cancelled/rejected in the selected period.`,
          });
        }
      }

      return {
        periodDays: days,
        summary: {
          grossSalesPoisha: grossSales,
          discountsPoisha: Number(summary.discounts_poisha),
          refundsPoisha: refunds,
          netSalesPoisha: netSales,
          orderCount: Number(summary.order_count),
          completedCount: Number(summary.completed_count),
          cancelledCount: Number(summary.cancelled_count),
          avgOrderValuePoisha: Number(summary.order_count) > 0 ? Math.round(grossSales / Number(summary.order_count)) : 0,
          avgPrepMinutes: Math.round(Number(summary.avg_prep_minutes)),
          foodCostPoisha: totalFoodCost,
          operatingExpensesPoisha: totalExpenses,
          estimatedProfitPoisha:
            canSeeCost && totalFoodCost !== null && totalExpenses !== null
              ? netSales - totalFoodCost - totalExpenses
              : null,
          profitIsEstimate: hasIncompleteCost || totalExpenses === 0,
        },
        dailyTrend,
        paymentMix,
        itemPerformance,
        insights,
      };
    });

    if (exportCsv) {
      const lines = [
        'Date,Orders,Revenue(BDT)',
        ...data.dailyTrend.map((d) => `${d.date},${d.orders},${(Number(d.revenue_poisha) / 100).toFixed(2)}`),
      ];
      return new NextResponse(lines.join('\n'), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="qrdine-sales-${days}d.csv"`,
        },
      });
    }

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
