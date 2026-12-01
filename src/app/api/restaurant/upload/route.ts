import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { requireTenantAuth } from '@/lib/auth/session';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { checkRateLimit } from '@/lib/security';
import { env } from '@/lib/env';

const MAX_BYTES = 2 * 1024 * 1024; // 2MB

function detectImageType(buf: Buffer): { ext: 'png' | 'jpg' | 'webp'; mime: string } | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantAuth(['menu.write', 'settings.manage']);
    checkRateLimit(`upload:${ctx.restaurantId}:${ctx.userId}`, 25, 300_000, 'Upload rate limit exceeded.');

    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new DomainError('Missing image file field', 400, 'MISSING_FILE');
    }
    if (file.size === 0 || file.size > MAX_BYTES) {
      throw new DomainError('Image file must be between 1 byte and 2MB', 400, 'INVALID_FILE_SIZE');
    }

    const arrayBuf = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const detected = detectImageType(buffer);
    if (!detected) {
      throw new DomainError(
        'Unsupported file format. Only valid PNG, JPEG, or WebP images are allowed.',
        400,
        'UNSUPPORTED_IMAGE_FORMAT'
      );
    }

    const filename = `${crypto.randomUUID()}.${detected.ext}`;

    // Preferred: Supabase Storage (persistent, CDN-backed) when configured server-side.
    const { url: sbUrl, serviceRoleKey, imageBucket } = env.supabase;
    if (sbUrl && serviceRoleKey) {
      const objectPath = `${ctx.restaurantId}/${filename}`;
      const resp = await fetch(`${sbUrl}/storage/v1/object/${imageBucket}/${objectPath}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceRoleKey}`,
          apikey: serviceRoleKey,
          'Content-Type': detected.mime,
          'x-upsert': 'false',
        },
        body: new Uint8Array(buffer),
      });
      if (!resp.ok) {
        throw new DomainError('Image storage upload failed. Please try again.', 502, 'STORAGE_UPLOAD_FAILED');
      }
      return NextResponse.json(
        {
          ok: true,
          url: `${sbUrl}/storage/v1/object/public/${imageBucket}/${objectPath}`,
          mime: detected.mime,
          sizeBytes: buffer.length,
          storage: 'supabase',
        },
        { status: 201 }
      );
    }

    if (env.nodeEnv === 'production' && process.env.ALLOW_LOCAL_UPLOADS !== 'true') {
      throw new DomainError(
        'Image storage is not configured (set NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY).',
        503,
        'STORAGE_UNCONFIGURED'
      );
    }

    const uploadDir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), '.data', 'uploads', ctx.restaurantId);
    await fs.mkdir(uploadDir, { recursive: true });
    await fs.writeFile(path.join(/*turbopackIgnore: true*/ uploadDir, filename), buffer);

    return NextResponse.json(
      {
        ok: true,
        url: `/api/uploads/${ctx.restaurantId}/${filename}`,
        mime: detected.mime,
        sizeBytes: buffer.length,
        storage: 'local',
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
