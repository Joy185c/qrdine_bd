import { NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { handleApiError } from '@/lib/api-helpers';
import { getOperationalHealth } from '@/lib/platform-analytics';

export async function GET() {
  try {
    await requireSuperAdmin();
    const data = await getOperationalHealth();
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
