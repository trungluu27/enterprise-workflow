import type { NotificationType } from '@ew/contracts';
import type { Db } from '@ew/platform';
import { notify, notifyTask } from './org';
import type { Storage } from './storage';

/** Gửi các mốc nhắc tới hạn. Dòng đang được tiến trình khác xử lý thì bỏ qua, nên mỗi mốc chỉ gửi một lần. */
export async function scanDeadlines(db: Db): Promise<number> {
  return db.system(async (c) => {
    const { rows } = await c.query(
      `SELECT k.*, t.code, t.title, t.creator_id, t.state->'slots' slots, tp.owner_id, k.due_at <= now() is_due, k.escalate_at <= now() is_late
       FROM tasks k JOIN tickets t ON t.id = k.ticket_id JOIN templates tp ON tp.id = t.template_id
       WHERE k.status = 'open' AND k.escalated_at IS NULL AND k.remind_at <= now()
         AND (k.reminded_at IS NULL OR (k.overdue_at IS NULL AND k.due_at <= now()) OR k.escalate_at <= now())
       ORDER BY k.due_at LIMIT 500 FOR UPDATE OF k SKIP LOCKED`,
    );
    for (const k of rows) {
      const payload = (type: NotificationType, userIds: string[], body: string) => ({ type, userIds, ticketId: k.ticket_id as string, ticketCode: k.code as string, title: k.title as string, body });
      const remind = (type: NotificationType, body: string) => notifyTask(c, k.tenant_id, payload(type, [k.user_id], body), { kind: k.kind, creatorId: k.creator_id, slots: k.slots ?? [] });
      if (k.is_due) {
        if (!k.overdue_at) await remind('overdue', `Đã quá hạn: ${k.name}`);
      } else if (!k.reminded_at) await remind('due_soon', `Sắp hết hạn: ${k.name}`);
      if (k.is_late) await notify(c, k.tenant_id, payload('escalated', [k.owner_id], `Bước "${k.name}" đã quá hạn hơn một ngày làm việc`));
      await c.query(
        `UPDATE tasks SET reminded_at = coalesce(reminded_at, now()), overdue_at = CASE WHEN $2 THEN coalesce(overdue_at, now()) END,
           escalated_at = CASE WHEN $3 THEN now() END WHERE id = $1`,
        [k.id, k.is_due, k.is_late],
      );
    }
    return rows.length;
  });
}

/** Dọn tệp tải lên rồi bỏ và mã chống trùng cũ. */
export async function cleanup(db: Db, storage: Storage) {
  const orphans = await db.system(
    async (c) => (await c.query("DELETE FROM files WHERE ticket_id IS NULL AND created_at < now() - interval '2 days' RETURNING id, tenant_id")).rows,
  );
  for (const f of orphans) await storage.remove(`${f.tenant_id}/${f.id}`).catch((e: Error) => console.error('[dọn tệp]', f.id, e.message));
  await db.system(async (c) => {
    await c.query("DELETE FROM idempotency WHERE created_at < now() - interval '2 days'");
    await c.query("DELETE FROM processed_events WHERE at < now() - interval '30 days'");
  });
}
