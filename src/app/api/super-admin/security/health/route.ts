import { NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { handleApiError } from '@/lib/api-helpers';
import { getSecuritySystemHealth } from '@/lib/security-center';

export async function GET() {
  try {
    await requireSuperAdmin();
    const health = await getSecuritySystemHealth();
    return NextResponse.json({ health });
  } catch (err) {
    return handleApiError(err);
  }
}
