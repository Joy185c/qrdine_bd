import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { env } from '@/lib/env';
import { writeAuditLog } from '@/lib/audit';
import { PLATFORM_ASSET_TENANT_ID, getPlatformSettings } from '@/lib/platform-config';

function detectImageType(buf: Buffer): { ext: 'png' | 'jpg' | 'webp'; mime: string } | null {
  if (buf.length < 12) return null;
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
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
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
    const ctx = await requireSuperAdmin();
    const ip = getClientIp(req);
    checkRateLimit(`sa-logo-upload:${ctx.userId}`, 15, 300_000, 'Upload rate limit exceeded');

    const settings = await getPlatformSettings();
    const maxBytes = (settings.max_upload_size_mb || 2) * 1024 * 1024;

    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new DomainError('Missing image file field', 400, 'MISSING_FILE');
    }
    if (file.size === 0 || file.size > maxBytes) {
      throw new DomainError(
        `Logo file must be between 1 byte and ${settings.max_upload_size_mb}MB`,
        400,
        'INVALID_FILE_SIZE'
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const detected = detectImageType(buffer);
    if (!detected) {
      throw new DomainError('Only valid PNG, JPEG, or WebP images are allowed.', 400, 'UNSUPPORTED_IMAGE_FORMAT');
    }

    const filename = `${crypto.randomUUID()}.${detected.ext}`;
    let logoUrl = `/api/uploads/${PLATFORM_ASSET_TENANT_ID}/${filename}`;
    let storage = 'local_disk';

    const { url: sbUrl, serviceRoleKey, imageBucket } = env.supabase;
    if (sbUrl && serviceRoleKey) {
      const objectPath = `platform/${filename}`;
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
        throw new DomainError('Supabase Storage upload failed', 502, 'STORAGE_UPLOAD_FAILED');
      }
      logoUrl = `${sbUrl}/storage/v1/object/public/${imageBucket}/${objectPath}`;
      storage = 'supabase_storage';
    } else {
      const uploadDir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), '.data', 'uploads', PLATFORM_ASSET_TENANT_ID);
      await fs.mkdir(uploadDir, { recursive: true });
      await fs.writeFile(path.join(/*turbopackIgnore: true*/ uploadDir, filename), buffer);
    }

    await withPlatformContext(async (db) => {
      await db.query(
        `UPDATE platform_settings SET platform_logo_url = $1, updated_by_user_id = $2, updated_at = NOW() WHERE id = 'global'`,
        [logoUrl, ctx.userId]
      );
      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'platform_logo_updated',
        entityType: 'platform_settings',
        entityId: 'global',
        reason: `Uploaded platform logo (${storage})`,
        beforeData: { platform_logo_url: settings.platform_logo_url },
        afterData: { platform_logo_url: logoUrl, storage },
        ipAddress: ip,
      });
    });

    return NextResponse.json({ ok: true, url: logoUrl, storage });
  } catch (err) {
    return handleApiError(err);
  }
}
