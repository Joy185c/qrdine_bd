import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { writeAuditLog } from '@/lib/audit';
import { getPlatformFeatureFlags } from '@/lib/platform-config';

const ToggleFeatureSchema = z.object({
  code: z.string().trim().min(1).max(60),
  is_enabled: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

export async function GET() {
  try {
    await requireSuperAdmin();
    const features = await getPlatformFeatureFlags();
    return NextResponse.json({ features });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const ip = getClientIp(req);
    checkRateLimit(`sa-feature:${ctx.userId}`, 30, 60_000, 'Too many feature flag changes');

    const body = ToggleFeatureSchema.parse(await req.json());

    const result = await withPlatformContext(async (db) => {
      const allFlags = await getPlatformFeatureFlags(db);
      const target = allFlags.find((f) => f.code === body.code);
      if (!target) {
        throw new DomainError(`Unknown platform module: ${body.code}`, 404, 'FEATURE_NOT_FOUND');
      }

      if (!body.is_enabled && target.is_critical) {
        throw new DomainError(
          `Critical infrastructure module "${target.name}" cannot be disabled.`,
          400,
          'CRITICAL_MODULE_PROTECTED'
        );
      }

      // Dependency validation
      if (!body.is_enabled) {
        const activeDependents = allFlags.filter(
          (f) => f.code !== target.code && f.is_enabled && (f.dependencies || []).includes(target.code)
        );
        if (activeDependents.length > 0) {
          throw new DomainError(
            `Cannot disable "${target.name}" while dependent modules are enabled: ${activeDependents
              .map((d) => d.name)
              .join(', ')}`,
            409,
            'DEPENDENCY_CONFLICT',
            { dependents: activeDependents.map((d) => d.code) }
          );
        }
      } else {
        const disabledDeps = (target.dependencies || [])
          .map((depCode) => allFlags.find((f) => f.code === depCode))
          .filter((d): d is NonNullable<typeof d> => Boolean(d && !d.is_enabled));
        if (disabledDeps.length > 0) {
          throw new DomainError(
            `Cannot enable "${target.name}" while required dependencies are disabled: ${disabledDeps
              .map((d) => d.name)
              .join(', ')}`,
            409,
            'DEPENDENCY_DISABLED',
            { missingDependencies: disabledDeps.map((d) => d.code) }
          );
        }
      }

      await db.query(
        `UPDATE platform_feature_flags
         SET is_enabled = $2, updated_by_user_id = $3, updated_at = NOW()
         WHERE code = $1`,
        [target.code, body.is_enabled, ctx.userId]
      );

      await writeAuditLog(db, {
        actorUserId: ctx.userId,
        actorRole: 'super_admin',
        action: 'platform_feature_toggled',
        entityType: 'platform_feature_flag',
        entityId: target.code,
        reason: body.reason ?? `${body.is_enabled ? 'Enabled' : 'Disabled'} ${target.name}`,
        beforeData: { code: target.code, is_enabled: target.is_enabled },
        afterData: { code: target.code, is_enabled: body.is_enabled },
        ipAddress: ip,
      });

      return getPlatformFeatureFlags(db);
    });

    return NextResponse.json({ ok: true, features: result });
  } catch (err) {
    return handleApiError(err);
  }
}
