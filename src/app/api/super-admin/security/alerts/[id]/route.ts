import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/auth/session';
import { withPlatformContext } from '@/lib/db';
import { DomainError, handleApiError } from '@/lib/api-helpers';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin();
    const { id } = await context.params;

    const data = await withPlatformContext(async (db) => {
      const { rows: alertRows } = await db.query(
        `SELECT sa.*, r.name AS restaurant_name,
                au.email AS assigned_to_email,
                ack.email AS acknowledged_by_email,
                res.email AS resolved_by_email
         FROM security_alerts sa
         LEFT JOIN restaurants r ON r.id = sa.restaurant_id
         LEFT JOIN users au ON au.id = sa.assigned_to_user_id
         LEFT JOIN users ack ON ack.id = sa.acknowledged_by_user_id
         LEFT JOIN users res ON res.id = sa.resolved_by_user_id
         WHERE sa.id = $1
         LIMIT 1`,
        [id]
      );
      if (!alertRows[0]) throw new DomainError('Security alert not found', 404, 'ALERT_NOT_FOUND');

      const { rows: history } = await db.query(
        `SELECT sah.*, u.email AS actor_email
         FROM security_alert_history sah
         LEFT JOIN users u ON u.id = sah.actor_user_id
         WHERE sah.alert_id = $1
         ORDER BY sah.created_at DESC`,
        [id]
      );

      const { rows: admins } = await db.query<{ id: string; email: string }>(
        `SELECT id, email FROM users WHERE is_super_admin = TRUE AND is_active = TRUE ORDER BY email ASC`
      );

      return { alert: alertRows[0], history, admins };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
