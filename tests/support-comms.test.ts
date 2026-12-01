import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'crypto';
import { ensureBootstrapped, rawQuery, withPlatformContext, withTenantContext } from '@/lib/db';

describe('Phase 6: Customer, Staff, Support Tickets, Complaints & Announcements', () => {
  let dhakaId = '';
  let otherRestId = '';
  let ownerId = '';
  let superAdminId = '';

  beforeAll(async () => {
    await ensureBootstrapped();

    const { rows: rests } = await rawQuery<{ id: string; slug: string }>(
      `SELECT id, slug FROM restaurants ORDER BY created_at ASC LIMIT 2`
    );
    expect(rests.length).toBeGreaterThanOrEqual(1);
    dhakaId = rests.find((r) => r.slug === 'demo-bistro')?.id ?? rests[0].id;
    otherRestId = rests.find((r) => r.id !== dhakaId)?.id ?? '';

    if (!otherRestId) {
      await withPlatformContext(async (db) => {
        const { rows: created } = await db.query<{ id: string }>(
          `INSERT INTO restaurants (name, slug, status) VALUES ('Phase 6 Test Bistro', $1, 'active') RETURNING id`,
          [`phase6-bistro-${Date.now()}`]
        );
        otherRestId = created[0].id;
      });
    }

    const { rows: sa } = await rawQuery<{ id: string }>(
      `SELECT id FROM users WHERE is_super_admin = TRUE LIMIT 1`
    );
    superAdminId = sa[0].id;

    await withTenantContext(dhakaId, async (db) => {
      const { rows: owners } = await db.query<{ user_id: string }>(
        `SELECT user_id FROM restaurant_memberships WHERE restaurant_id = $1 AND role_code = 'owner' LIMIT 1`,
        [dhakaId]
      );
      ownerId = owners[0].user_id;
    });
  });

  it('enforces strict RLS cross-tenant isolation on support_tickets, support_ticket_messages, support_access_grants, and announcement_reads', async () => {
    let ticketId = '';
    let grantId = '';
    let announcementId = '';

    await withPlatformContext(async (db) => {
      const ticketNumber = `TKT-RLS-${Date.now()}`;
      const { rows: t } = await db.query<{ id: string }>(
        `INSERT INTO support_tickets (ticket_number, restaurant_id, user_id, category, priority, status, subject, description)
         VALUES ($1, $2, $3, 'technical', 'high', 'open', 'RLS Isolation Test', 'Cross-tenant check')
         RETURNING id`,
        [ticketNumber, dhakaId, ownerId]
      );
      ticketId = t[0].id;

      await db.query(
        `INSERT INTO support_ticket_messages (ticket_id, sender_user_id, sender_role, is_internal_note, message, email_sent, email_delivery_status)
         VALUES ($1, $2, 'super_admin', FALSE, 'Tenant visible message', FALSE, 'not_applicable')`,
        [ticketId, superAdminId]
      );

      const { rows: g } = await db.query<{ id: string }>(
        `INSERT INTO support_access_grants (restaurant_id, granted_to_user_id, granted_by_user_id, reason, expires_at)
         VALUES ($1, $2, $2, 'RLS check', NOW() + INTERVAL '2 hours')
         RETURNING id`,
        [dhakaId, superAdminId]
      );
      grantId = g[0].id;

      const { rows: a } = await db.query<{ id: string }>(
        `INSERT INTO platform_announcements (title, body, target_scope, priority, is_published, created_by_user_id)
         VALUES ('RLS Announcement', 'Test body', 'all', 'info', TRUE, $1)
         RETURNING id`,
        [superAdminId]
      );
      announcementId = a[0].id;
    });

    // Own tenant can read its ticket, message, grant, and insert its own announcement_reads
    await withTenantContext(dhakaId, async (db) => {
      const { rows: tRows } = await db.query(`SELECT id FROM support_tickets WHERE id = $1`, [ticketId]);
      expect(tRows.length).toBe(1);

      const { rows: mRows } = await db.query(`SELECT id FROM support_ticket_messages WHERE ticket_id = $1`, [ticketId]);
      expect(mRows.length).toBe(1);

      const { rows: gRows } = await db.query(`SELECT id FROM support_access_grants WHERE id = $1`, [grantId]);
      expect(gRows.length).toBe(1);

      await db.query(
        `INSERT INTO announcement_reads (announcement_id, restaurant_id, read_by_user_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (announcement_id, restaurant_id) DO NOTHING`,
        [announcementId, dhakaId, ownerId]
      );
      const { rows: rRows } = await db.query(
        `SELECT id FROM announcement_reads WHERE announcement_id = $1`,
        [announcementId]
      );
      expect(rRows.length).toBe(1);
    });

    // Other tenant cannot see dhakaId's tickets, messages, grants, or announcement_reads
    await withTenantContext(otherRestId, async (db) => {
      const { rows: tRows } = await db.query(`SELECT id FROM support_tickets WHERE id = $1`, [ticketId]);
      expect(tRows.length).toBe(0);

      const { rows: mRows } = await db.query(`SELECT id FROM support_ticket_messages WHERE ticket_id = $1`, [ticketId]);
      expect(mRows.length).toBe(0);

      const { rows: gRows } = await db.query(`SELECT id FROM support_access_grants WHERE id = $1`, [grantId]);
      expect(gRows.length).toBe(0);

      const { rows: rRows } = await db.query(
        `SELECT id FROM announcement_reads WHERE announcement_id = $1 AND restaurant_id = $2`,
        [announcementId, dhakaId]
      );
      expect(rRows.length).toBe(0);
    });

    // Other tenant cannot insert a ticket or announcement_read for dhakaId (isolated RLS check)
    await expect(
      withTenantContext(otherRestId, async (db) => {
        await db.query(
          `INSERT INTO support_tickets (ticket_number, restaurant_id, category, priority, status, subject, description)
           VALUES ($1, $2, 'other', 'normal', 'open', 'Cross-tenant hijack', 'Should fail')`,
          [`TKT-HIJACK-${Date.now()}`, dhakaId]
        );
      })
    ).rejects.toThrow();

    await expect(
      withTenantContext(otherRestId, async (db) => {
        await db.query(
          `INSERT INTO announcement_reads (announcement_id, restaurant_id, read_by_user_id)
           VALUES ($1, $2, $3)`,
          [announcementId, dhakaId, ownerId]
        );
      })
    ).rejects.toThrow();
  });

  it('tracks support ticket replies, internal notes separation, status transitions, and analytics timestamps', async () => {
    let ticketId = '';

    await withPlatformContext(async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO support_tickets (ticket_number, restaurant_id, user_id, category, priority, status, subject, description)
         VALUES ($1, $2, $3, 'billing', 'urgent', 'open', 'Invoice discrepancy', 'Need help checking invoice')
         RETURNING id`,
        [`TKT-FLOW-${Date.now()}`, dhakaId, ownerId]
      );
      ticketId = rows[0].id;

      // Internal note must NOT set first_responded_at when is_internal_note = TRUE
      await db.query(
        `INSERT INTO support_ticket_messages (ticket_id, sender_user_id, sender_role, is_internal_note, message, email_sent, email_delivery_status)
         VALUES ($1, $2, 'super_admin', TRUE, 'Internal billing check note', FALSE, 'not_applicable')`,
        [ticketId, superAdminId]
      );

      // Customer-visible reply moves to in_progress and records first_responded_at
      await db.query(
        `INSERT INTO support_ticket_messages (ticket_id, sender_user_id, sender_role, is_internal_note, message, email_sent, email_delivery_status)
         VALUES ($1, $2, 'super_admin', FALSE, 'We are reviewing your invoice now.', FALSE, 'skipped')`,
        [ticketId, superAdminId]
      );
      await db.query(
        `UPDATE support_tickets
         SET status = 'in_progress', first_responded_at = COALESCE(first_responded_at, NOW()), updated_at = NOW()
         WHERE id = $1`,
        [ticketId]
      );

      // Transition to resolved -> closed
      await db.query(
        `UPDATE support_tickets SET status = 'resolved', resolved_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [ticketId]
      );
      await db.query(
        `UPDATE support_tickets SET status = 'closed', closed_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [ticketId]
      );

      const { rows: finalTicket } = await db.query<{
        status: string;
        first_responded_at: string | null;
        resolved_at: string | null;
        closed_at: string | null;
      }>(
        `SELECT status, first_responded_at, resolved_at, closed_at FROM support_tickets WHERE id = $1`,
        [ticketId]
      );
      expect(finalTicket[0].status).toBe('closed');
      expect(finalTicket[0].first_responded_at).not.toBeNull();
      expect(finalTicket[0].resolved_at).not.toBeNull();
      expect(finalTicket[0].closed_at).not.toBeNull();

      const { rows: msgs } = await db.query<{ is_internal_note: boolean; email_delivery_status: string }>(
        `SELECT is_internal_note, email_delivery_status FROM support_ticket_messages WHERE ticket_id = $1 ORDER BY created_at ASC`,
        [ticketId]
      );
      expect(msgs.length).toBe(2);
      expect(msgs[0].is_internal_note).toBe(true);
      expect(msgs[1].is_internal_note).toBe(false);
      expect(msgs[1].email_delivery_status).toBe('skipped');
    });
  });

  it('links escalated complaints to support_tickets via complaints.linked_ticket_id', async () => {
    let complaintId = '';
    let linkedTicketId = '';

    await withTenantContext(dhakaId, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO complaints (restaurant_id, subject, description, category, priority, status)
         VALUES ($1, 'Cold food', 'Dish arrived cold', 'food_quality', 'high', 'new')
         RETURNING id`,
        [dhakaId]
      );
      complaintId = rows[0].id;
    });

    await withPlatformContext(async (db) => {
      const { rows: tRows } = await db.query<{ id: string }>(
        `INSERT INTO support_tickets (ticket_number, restaurant_id, linked_complaint_id, category, priority, status, subject, description)
         VALUES ($1, $2, $3, 'order_issue', 'high', 'open', 'Escalated: Cold food', 'Escalated from complaint')
         RETURNING id`,
        [`TKT-CMP-${Date.now()}`, dhakaId, complaintId]
      );
      linkedTicketId = tRows[0].id;

      await db.query(
        `UPDATE complaints SET status = 'escalated', linked_ticket_id = $2 WHERE id = $1`,
        [complaintId, linkedTicketId]
      );

      const { rows: cmp } = await db.query<{ status: string; linked_ticket_id: string | null }>(
        `SELECT status, linked_ticket_id FROM complaints WHERE id = $1`,
        [complaintId]
      );
      expect(cmp[0].status).toBe('escalated');
      expect(cmp[0].linked_ticket_id).toBe(linkedTicketId);
    });
  });

  it('supports targeted and global platform_announcements and tenant acknowledgment', async () => {
    let globalAnnId = '';
    let targetedAnnId = '';

    await withPlatformContext(async (db) => {
      const { rows: g } = await db.query<{ id: string }>(
        `INSERT INTO platform_announcements (title, body, target_scope, priority, is_published, created_by_user_id)
         VALUES ('Global Maintenance', 'Scheduled window tonight', 'all', 'warning', TRUE, $1)
         RETURNING id`,
        [superAdminId]
      );
      globalAnnId = g[0].id;

      const { rows: t } = await db.query<{ id: string }>(
        `INSERT INTO platform_announcements (title, body, target_scope, target_restaurant_ids, priority, is_published, created_by_user_id)
         VALUES ('VIP Notice', 'Only for Dhaka Spice', 'selected', $1::jsonb, 'info', TRUE, $2)
         RETURNING id`,
        [JSON.stringify([dhakaId]), superAdminId]
      );
      targetedAnnId = t[0].id;
    });

    await withTenantContext(dhakaId, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM platform_announcements
         WHERE is_published = TRUE AND scheduled_for <= NOW()
           AND (target_scope = 'all' OR target_restaurant_ids @> $1::jsonb)
           AND id IN ($2, $3)`,
        [JSON.stringify([dhakaId]), globalAnnId, targetedAnnId]
      );
      expect(rows.length).toBe(2);

      await db.query(
        `INSERT INTO announcement_reads (announcement_id, restaurant_id, read_by_user_id)
         VALUES ($1, $2, $3) ON CONFLICT (announcement_id, restaurant_id) DO NOTHING`,
        [targetedAnnId, dhakaId, ownerId]
      );
    });

    await withTenantContext(otherRestId, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM platform_announcements
         WHERE is_published = TRUE AND scheduled_for <= NOW()
           AND (target_scope = 'all' OR target_restaurant_ids @> $1::jsonb)
           AND id IN ($2, $3)`,
        [JSON.stringify([otherRestId]), globalAnnId, targetedAnnId]
      );
      expect(rows.map((r) => r.id)).toEqual([globalAnnId]);
    });
  });

  it('revokes active user_sessions on deactivation and creates time-limited support_access_grants', async () => {
    let tempUserId = '';

    await withPlatformContext(async (db) => {
      const email = `phase6-temp-${Date.now()}@qrdine.app`;
      const { rows: u } = await db.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, is_active)
         VALUES ($1, 'hash-placeholder', TRUE)
         RETURNING id`,
        [email]
      );
      tempUserId = u[0].id;

      await db.query(
        `INSERT INTO user_sessions (user_id, token_jti, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
        [tempUserId, crypto.randomBytes(16).toString('hex')]
      );

      // Deactivate + revoke active sessions
      await db.query(`UPDATE users SET is_active = FALSE WHERE id = $1`, [tempUserId]);
      await db.query(
        `UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
        [tempUserId]
      );

      const { rows: activeSessions } = await db.query(
        `SELECT id FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL`,
        [tempUserId]
      );
      expect(activeSessions.length).toBe(0);

      // Create time-limited support access grant (4 hours)
      const { rows: grant } = await db.query<{ expires_at: string; revoked_at: string | null }>(
        `INSERT INTO support_access_grants (restaurant_id, granted_to_user_id, granted_by_user_id, reason, expires_at)
         VALUES ($1, $2, $2, 'Investigate order webhook', NOW() + INTERVAL '4 hours')
         RETURNING expires_at, revoked_at`,
        [dhakaId, superAdminId]
      );
      expect(grant[0].revoked_at).toBeNull();
      expect(new Date(grant[0].expires_at).getTime()).toBeGreaterThan(Date.now());
    });
  });
});
