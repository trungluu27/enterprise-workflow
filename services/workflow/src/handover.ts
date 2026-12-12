import type { UserLockedPayload } from '@ew/contracts';
import { handover, type Definition } from '@ew/engine';
import type { DomainEvent, Tx } from '@ew/platform';
import { applyIdentityEvent, loadOrg } from './org';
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

  const org = await loadOrg(c);
  const tickets = await c.query<TicketRow>(
    `SELECT t.*, tp.owner_id, tp.name template_name, ver.definition FROM tickets t
     JOIN templates tp ON tp.id = t.template_id JOIN template_versions ver ON ver.id = t.version_id
     WHERE t.status IN ('running', 'needs_info') AND EXISTS (SELECT 1 FROM tasks k WHERE k.ticket_id = t.id AND k.user_id = $1 AND k.status = 'open')
     ORDER BY t.id FOR UPDATE OF t`,
    [p.userId],
  );
  for (const t of tickets.rows) {
    const r = t.state && handover(t.definition, t.state, p.userId, { org, creatorId: t.creator_id, ownerId: t.owner_id });
    if (r) await applyResult(c, t, r, org, { type: 'handover', from: p.userId });
    else console.error(`[handover] phiếu ${t.code}: không tìm được người nhận việc của ${p.userId}`);
  }
}
