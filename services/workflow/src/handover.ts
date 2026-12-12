import type { UserLockedPayload } from '@ew/contracts';
import { handover, type Definition } from '@ew/engine';
import type { Db, DomainEvent, Tx } from '@ew/platform';
import { NO_TICKET } from './delegations';
import { applyIdentityEvent, loadOrg, notify, orgLock } from './org';
import { applyResult, type TicketRow } from './tickets';

/** Điểm nhận mọi sự kiện từ service Tài khoản. */
export async function handleIdentityEvent(c: Tx, e: DomainEvent): Promise<void> {
  if (e.type === 'user.locked') return lockUser(c, e.tenantId, e.payload as UserLockedPayload);
  if (e.type === 'user.unlocked') {
    await c.query('DELETE FROM substitutes WHERE user_id = $1', [(e.payload as { userId: string }).userId]);
    return;
  }
  return applyIdentityEvent(c, e);
}

async function lockUser(c: Tx, tenantId: string, p: UserLockedPayload) {
  await orgLock(c, tenantId, 'exclusive');
  const user = (await c.query('SELECT status, version FROM org_users WHERE id = $1', [p.userId])).rows[0];
  // Sự kiện cũ chạy lại sau khi người này đã được mở khóa.
  if (user && user.version > p.version && user.status !== 'locked') return;
  await c.query("UPDATE org_users SET status = 'locked' WHERE id = $1", [p.userId]);
  await c.query(
    'INSERT INTO substitutes (user_id, tenant_id, replacement_id) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET replacement_id = EXCLUDED.replacement_id',
    [p.userId, tenantId, p.replacementId],
  );
  await c.query('UPDATE templates SET owner_id = $2, updated_at = now() WHERE owner_id = $1', [p.userId, p.ownerId]);

  const drafts = await c.query<{ id: string; draft: Definition }>('SELECT id, draft FROM templates WHERE draft::text LIKE $1 FOR UPDATE', [`%${p.userId}%`]);
  for (const { id, draft } of drafts.rows) {
    let changed = false;
    for (const n of draft.nodes) {
      if ((n.type !== 'approve' && n.type !== 'work') || n.assignee.kind !== 'users' || !n.assignee.userIds.includes(p.userId)) continue;
      n.assignee.userIds = [...new Set(n.assignee.userIds.map((u) => (u === p.userId ? p.replacementId : u)))];
      changed = true;
    }
    if (!changed) continue;
    // Bản nháp chưa sửa gì so với bản đã phát hành thì vẫn coi là chưa có thay đổi.
    await c.query(
      `UPDATE templates SET draft = $2, revision = revision + 1,
         published_revision = CASE WHEN published_revision = revision THEN revision + 1 ELSE published_revision END WHERE id = $1`,
      [id, JSON.stringify(draft)],
    );
  }

  await endDelegations(c, tenantId, p.userId);
  await moveOpenTasks(c, p.userId);
}

/** Người bị khóa không nhận ủy quyền được nữa. Báo người vắng để họ chọn người khác, không tự chuyển cho người thứ ba. */
async function endDelegations(c: Tx, tenantId: string, userId: string) {
  const { rows } = await c.query(
    "UPDATE delegations SET cancelled_at = now() WHERE cancelled_at IS NULL AND ends_on >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AND (user_id = $1 OR delegate_id = $1) RETURNING user_id, delegate_id",
    [userId],
  );
  const name = (await c.query('SELECT name FROM org_users WHERE id = $1', [userId])).rows[0]?.name ?? 'Người này';
  const admins = (await c.query("SELECT id FROM org_users WHERE role = 'admin' AND status = 'active'")).rows.map((r) => r.id as string);
  for (const d of rows) {
    if (d.delegate_id !== userId) continue;
    const away = (await c.query('SELECT name FROM org_users WHERE id = $1', [d.user_id])).rows[0]?.name;
    const base = { ...NO_TICKET, type: 'delegation_ended', title: 'Ủy quyền đã hủy' } as const;
    await notify(c, tenantId, { ...base, userIds: [d.user_id], body: `${name} đã bị khóa, hãy chọn người khác xử lý thay bạn` });
    await notify(c, tenantId, { ...base, userIds: admins, body: `${away} đang vắng nhưng người xử lý thay là ${name} đã bị khóa` }, d.user_id);
  }
}

async function moveOpenTasks(c: Tx, userId: string) {
  const org = await loadOrg(c);
  const tickets = await c.query<TicketRow>(
    `SELECT t.*, tp.owner_id, tp.name template_name, ver.definition FROM tickets t
     JOIN templates tp ON tp.id = t.template_id JOIN template_versions ver ON ver.id = t.version_id
     WHERE t.status IN ('running', 'needs_info') AND EXISTS (SELECT 1 FROM tasks k WHERE k.ticket_id = t.id AND k.user_id = $1 AND k.status = 'open')
     ORDER BY t.id FOR UPDATE OF t`,
    [userId],
  );
  for (const t of tickets.rows) {
    const r = t.state && handover(t.definition, t.state, userId, { org, creatorId: t.creator_id, ownerId: t.owner_id });
    if (r) await applyResult(c, t, r, org, { type: 'handover', from: userId });
    else console.error(`[handover] phiếu ${t.code}: không tìm được người nhận việc của ${userId}`);
  }
}

/** Lưới an toàn: chuyển nốt việc còn kẹt ở người đã bị khóa, dù vì lý do gì. */
export async function sweepLocked(db: Db) {
  const stuck = await db.system(
    async (c) =>
      (
        await c.query(
          `SELECT DISTINCT k.tenant_id, k.user_id FROM tasks k JOIN org_users u ON u.id = k.user_id JOIN substitutes s ON s.user_id = k.user_id
           WHERE k.status = 'open' AND u.status = 'locked'`,
        )
      ).rows,
  );
  for (const { tenant_id, user_id } of stuck) {
    await db.tenant(tenant_id, async (c) => {
      await orgLock(c, tenant_id, 'exclusive');
      await moveOpenTasks(c, user_id);
    });
  }
}
