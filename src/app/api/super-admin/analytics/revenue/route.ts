import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { handleApiError } from '@/lib/api-helpers';
import { getRevenueAnalytics, resolveAnalyticsDateRange } from '@/lib/platform-analytics';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const sp = req.nextUrl.searchParams;
    const range = resolveAnalyticsDateRange(sp.get('preset'), sp.get('from'), sp.get('to'));
    const data = await getRevenueAnalytics(range);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
