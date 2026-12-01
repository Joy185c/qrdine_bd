import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { handleApiError } from '@/lib/api-helpers';
import { getRestaurantPerformance, resolveAnalyticsDateRange } from '@/lib/platform-analytics';

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
    const sp = req.nextUrl.searchParams;
    const range = resolveAnalyticsDateRange(sp.get('preset'), sp.get('from'), sp.get('to'));
    const data = await getRestaurantPerformance(range, {
      search: sp.get('search') ?? '',
      sortBy: sp.get('sortBy') ?? 'gmv',
      page: Number(sp.get('page') ?? 1) || 1,
      limit: Number(sp.get('limit') ?? 20) || 20,
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
