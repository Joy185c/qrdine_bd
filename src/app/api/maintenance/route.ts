import { NextResponse } from 'next/server';
import { getPublicMaintenanceState } from '@/lib/platform-config';

export async function GET() {
  const status = await getPublicMaintenanceState();
  return NextResponse.json(status);
}
