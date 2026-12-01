import { NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { handleApiError } from '@/lib/api-helpers';
import { runSecurityConfigReview } from '@/lib/security-center';

export async function GET() {
  try {
    await requireSuperAdmin();
    const checks = await runSecurityConfigReview();
    return NextResponse.json({ checks });
  } catch (err) {
    return handleApiError(err);
  }
}
