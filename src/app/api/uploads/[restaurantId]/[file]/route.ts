import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE_RE = /^[0-9a-f-]+\.(png|jpg|webp)$/i;

const MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ restaurantId: string; file: string }> }
) {
  const { restaurantId, file } = await context.params;
  if (!UUID_RE.test(restaurantId) || !FILE_RE.test(file)) {
    return NextResponse.json({ error: 'Invalid upload path' }, { status: 400 });
  }

  const ext = file.split('.').pop()?.toLowerCase() ?? 'png';
  const fullPath = path.resolve(/*turbopackIgnore: true*/ process.cwd(), '.data', 'uploads', restaurantId, file);

  try {
    const bytes = await fs.readFile(fullPath);
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        'Content-Type': MIME_MAP[ext] ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Image not found' }, { status: 404 });
  }
}
