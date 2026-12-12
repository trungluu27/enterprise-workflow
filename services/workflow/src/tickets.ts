import { createHash } from 'node:crypto';
import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import {
  act, checkData, EngineError, formatMoney, reminderTimes, renderTitle, start,
  type Action, type Context, type Data, type Definition, type Org, type Result, type StepNode, type TicketState,
} from '@ew/engine';
import { conflict, CurrentUser, Db, forbidden, idOf, invalid, notFound, parse, type AuthUser, type Tx } from '@ew/platform';
import { z } from 'zod';
import { attachFiles } from './files';
import { asActor, DELEGATION_ACTIVE, loadCalendar, loadOrg, notify, notifyTask, orgLock, type Actor } from './org';
import { canManage, canStart, getTemplate } from './templates';

export type TicketStatus = 'draft' | TicketState['status'];
export interface TicketRow {
  id: string;
  tenant_id: string;
  template_id: string;
  version_id: string;
  code: string | null;
  title: string;
  status: TicketStatus;
  creator_id: string;
  draft_data: Data;
  state: TicketState | null;
  node_id: string | null;
  node_name: string | null;
  node_since: Date | null;
  submitted_at: Date | null;
  finished_at: Date | null;
  updated_at: Date;
  owner_id: string;
  template_name: string;
  definition: Definition;
}

const COVERED = `(SELECT d.user_id FROM delegations d WHERE d.delegate_id = $1 AND ${DELEGATION_ACTIVE})`;
/** Người $1 chưa có phần trong bước đang mở (một người không thành hai chữ ký). Cần bảng t. */
const NO_PART = `(NOT t.state->'slots' @> jsonb_build_array(jsonb_build_object('userId', $1::text))
  AND NOT t.state->'slots' @> jsonb_build_array(jsonb_build_object('by', $1::text, 'status', 'done')))`;
/**
 * Việc đang mở mà người $1 được làm thay. Không tính việc bổ sung và phiếu do chính họ tạo ở bước duyệt. Cần bảng k và t.
 * Danh sách người được làm thay là truy vấn con độc lập nên chỉ chạy một lần, không chạy theo từng dòng.
 */
const BEHALF = `(k.status = 'open' AND k.kind <> 'supplement' AND k.user_id IN ${COVERED} AND NOT (k.kind = 'approve' AND t.creator_id = $1) AND ${NO_PART})`;

/** Điều kiện xem phiếu, dùng chung cho mọi truy vấn. $1 = người xem, $2 = có phải Quản trị. Cần bảng t (phiếu) và tp (quy trình). */
export const VISIBLE = `(t.creator_id = $1 OR (t.status <> 'draft' AND ($2 OR tp.owner_id = $1
  OR EXISTS (SELECT 1 FROM viewers v WHERE v.ticket_id = t.id AND v.user_id = $1)
  OR (t.id IN (SELECT k.ticket_id FROM tasks k WHERE k.status = 'open' AND k.kind <> 'supplement' AND k.user_id IN ${COVERED}) AND ${NO_PART}))))`;

export async function getTicket(c: Tx, me: Actor, ticketId: string, lock = false): Promise<TicketRow> {
  const { rows } = await c.query<TicketRow>(
    `SELECT t.*, tp.owner_id, tp.name template_name, ver.definition
     FROM tickets t JOIN templates tp ON tp.id = t.template_id
     JOIN template_versions ver ON ver.id = CASE WHEN t.status = 'draft' THEN tp.version_id ELSE t.version_id END
     WHERE t.id = $3 AND ${VISIBLE} ${lock ? 'FOR UPDATE OF t' : ''}`,
    [me.id, me.role === 'admin', idOf(ticketId, 'phiếu')],
  );
  if (!rows[0]) throw notFound('phiếu');
  return rows[0];
}

const iso = (d: Date | null) => d?.toISOString() ?? null;
const taskView = (r: any) => ({
  id: r.id, nodeId: r.node_id, name: r.name, kind: r.kind, userId: r.user_id, openedAt: iso(r.opened_at), dueAt: iso(r.due_at),
  overdue: !!r.due_at && r.due_at < new Date(),
});
const brief = (t: TicketRow) => ({ id: t.id, code: t.code, title: t.title, status: t.status, nodeId: t.node_id, nodeName: t.node_name });

/**
 * Thao tác có mã chống trùng: cùng mã và cùng nội dung thì nhận lại kết quả cũ. Cùng mã nhưng nội dung khác nghĩa là
 * lần trước đã thành công mà người dùng không biết, nên phải báo. Lần đầu lỗi thì giao dịch hủy, được thử lại.
 */
async function once<T>(c: Tx, me: Actor, key: string | undefined, request: unknown, fn: () => Promise<T>): Promise<T> {
  if (!key) return fn();
  if (key.length > 100) throw invalid('Mã chống trùng không hợp lệ.');
  const hash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
  const first = await c.query('INSERT INTO idempotency (tenant_id, user_id, key, request) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [me.tenantId, me.id, key, hash]);
  if (!first.rowCount) {
    const old = (await c.query('SELECT request, response FROM idempotency WHERE user_id = $1 AND key = $2', [me.id, key])).rows[0];
    if (old.request !== hash) throw conflict('KEY_REUSED', 'Lần gửi trước của bạn đã được ghi nhận, thao tác vừa rồi chưa được thực hiện. Hãy xem lại phiếu.');
    return old.response;
  }
  const out = await fn();
  await c.query('UPDATE idempotency SET response = $3 WHERE user_id = $1 AND key = $2', [me.id, key, JSON.stringify(out)]);
  return out;
}

async function nextCode(c: Tx, tenantId: string, templateId: string, prefix: string) {
  const year = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric' }).format(new Date()));
  const { rows } = await c.query(
    `INSERT INTO counters (tenant_id, template_id, year, value) VALUES ($1, $2, $3, 1)
     ON CONFLICT (template_id, year) DO UPDATE SET value = counters.value + 1 RETURNING value`,
    [tenantId, templateId, year],
  );
  return `${prefix}-${year}-${String(rows[0].value).padStart(4, '0')}`;
}

/** Ghi kết quả của engine: trạng thái phiếu, lịch sử, việc được giao và thông báo. */
export async function applyResult(c: Tx, t: TicketRow, r: Result, org: Org, action: Action | { type: 'submit'; userId: string } | { type: 'handover'; from: string }) {
  const s = r.state;
  const actorId = action.type === 'button' ? (action.by ?? action.userId) : 'userId' in action ? action.userId : undefined;
  const ended = s.status === 'completed' || s.status === 'rejected' || s.status === 'cancelled';
  const moved = r.opened && action.type !== 'reassign' && action.type !== 'handover';
  const nodeName = ended ? null : s.status === 'needs_info' ? 'Chờ bổ sung' : moved ? r.opened!.name : t.node_name;
  t.title = renderTitle(t.definition, s.data, org) || t.template_name;
  Object.assign(t, { status: s.status, state: s, node_id: s.nodeId, node_name: nodeName });
  await c.query(
    `UPDATE tickets SET status = $2, state = $3, title = $4, node_id = $5, node_name = $6, updated_at = now(),
       node_since = CASE WHEN $7 THEN NULL WHEN $8 THEN now() ELSE node_since END, finished_at = CASE WHEN $7 THEN now() END WHERE id = $1`,
    [t.id, s.status, JSON.stringify(s), t.title, s.nodeId, nodeName, ended, !!moved],
  );
  // Ghi đúng ảnh chữ ký đang dùng lúc này; đổi chữ ký về sau không làm đổi phiếu.
  const signature = actorId ? ((await c.query('SELECT id FROM signatures WHERE user_id = $1 AND active', [actorId])).rows[0]?.id ?? null) : null;
  for (const h of r.history) {
    await c.query('INSERT INTO history (tenant_id, ticket_id, type, user_id, node_id, node_name, button, reason, details, signature_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [
      t.tenant_id, t.id, h.type, h.userId ?? null, h.nodeId ?? null, h.nodeName ?? null, h.button ?? null, h.reason ?? null, h.details ? JSON.stringify(h.details) : null,
      h.userId && ['submitted', 'resubmitted', 'acted'].includes(h.type) ? signature : null,
    ]);
  }

  if (action.type === 'button' || action.type === 'resubmit') {
    await c.query("UPDATE tasks SET status = 'done', closed_at = now(), done_by = $3 WHERE ticket_id = $1 AND user_id = $2 AND status = 'open'", [t.id, action.userId, actorId]);
    // Người làm thay giữ quyền xem phiếu mình đã xử lý sau khi hết ủy quyền.
    await c.query('INSERT INTO viewers (tenant_id, ticket_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [t.tenant_id, t.id, actorId]);
  }
  if (action.type === 'reassign' || action.type === 'handover') {
    await c.query("UPDATE tasks SET status = 'closed', closed_at = now() WHERE ticket_id = $1 AND user_id = $2 AND status = 'open'", [t.id, action.from]);
  } else if (ended || moved) {
    await c.query("UPDATE tasks SET status = 'closed', closed_at = now() WHERE ticket_id = $1 AND status = 'open'", [t.id]);
  }

  const base = { ticketId: t.id, ticketCode: t.code!, title: t.title };
  if (r.opened) {
    const o = r.opened;
    const now = new Date();
    const at = o.due ? reminderTimes(await loadCalendar(c), now, o.due) : null;
    for (const userId of o.userIds) {
      await c.query(
        `INSERT INTO tasks (tenant_id, ticket_id, node_id, name, kind, user_id, opened_at, due_at, remind_at, escalate_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [t.tenant_id, t.id, o.nodeId, o.name, o.kind, userId, now, at?.dueAt ?? null, at?.remindAt ?? null, at?.escalateAt ?? null],
      );
      await c.query('INSERT INTO viewers (tenant_id, ticket_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [t.tenant_id, t.id, userId]);
    }
    const back = r.history.find((h) => h.type === 'returned');
    const type = !moved ? 'reassigned' : back ? 'returned' : 'task_assigned';
    const body = !back ? `Chờ bạn: ${o.name}` : `${o.kind === 'supplement' ? 'Cần bổ sung' : back.button}: ${back.reason}`;
    await notifyTask(c, t.tenant_id, { ...base, type, userIds: o.userIds, body }, { kind: o.kind, creatorId: t.creator_id, slots: s.slots }, actorId);
    if (moved && o.count === 10) {
      await notify(c, t.tenant_id, { ...base, type: 'reopened_often', userIds: [t.owner_id], body: `Bước "${o.name}" đã mở lại 10 lần` });
    }
  }
  if (ended) {
    const status = s.status as 'completed' | 'rejected' | 'cancelled';
    const reason = r.history.find((h) => h.reason)?.reason;
    const text = { completed: 'Phiếu đã hoàn thành', rejected: 'Phiếu bị từ chối', cancelled: 'Phiếu đã bị hủy' }[status];
    await notify(c, t.tenant_id, { ...base, type: status, userIds: [t.creator_id], body: status !== 'completed' && reason ? `${text}: ${reason}` : text }, actorId);
  }
}

const data = z.record(z.string(), z.unknown()).default({});
const reason = z.string().max(2000).optional();

@Controller()
export class TicketsController {
  constructor(@Inject(Db) private db: Db) {}

  @Get('home')
  home(@CurrentUser() user: AuthUser) {
    return asActor(this.db, user, async (c, me) => {
      const tasks = await c.query(
        `SELECT k.*, t.code, t.title, t.state->'data' data, tp.name template_name, ver.definition
         FROM tasks k JOIN tickets t ON t.id = k.ticket_id JOIN templates tp ON tp.id = t.template_id JOIN template_versions ver ON ver.id = t.version_id
         WHERE k.status = 'open' AND (k.user_id = $1 OR ${BEHALF}) ORDER BY k.due_at NULLS LAST, k.opened_at LIMIT 100`,
        [me.id],
      );
      const mine = await c.query<TicketRow & { waiting: string[] }>(
        `SELECT t.*, tp.name template_name, ARRAY(SELECT k.user_id FROM tasks k WHERE k.ticket_id = t.id AND k.status = 'open') waiting
         FROM tickets t JOIN templates tp ON tp.id = t.template_id
         WHERE t.creator_id = $1 AND (t.status IN ('draft', 'running', 'needs_info') OR t.updated_at > now() - interval '14 days')
         ORDER BY t.updated_at DESC LIMIT 50`,
        [me.id],
      );
      const reports = await c.query(
        "SELECT id, period_start, period_end, due_at FROM work_reports WHERE user_id = $1 AND submitted_at IS NULL AND closed_at IS NULL AND due_at BETWEEN now() - interval '7 days' AND now() + interval '3 days' ORDER BY due_at LIMIT 10",
        [me.id],
      );
      const away = await c.query(`SELECT d.delegate_id, d.ends_on FROM delegations d WHERE d.user_id = $1 AND ${DELEGATION_ACTIVE}`, [me.id]);
      return {
        reports: reports.rows.map((r) => ({ id: r.id, periodStart: r.period_start, periodEnd: r.period_end, dueAt: iso(r.due_at) })),
        delegation: away.rows[0] ? { delegateId: away.rows[0].delegate_id, endsOn: away.rows[0].ends_on } : null,
        tasks: tasks.rows.map((r) => {
          const def = r.definition as Definition;
          const node = def.nodes.find((n) => n.id === r.node_id) as StepNode | undefined;
          const money = def.fields.find((f) => f.type === 'money' && typeof r.data?.[f.id] === 'number');
          return {
            ...taskView(r), onBehalfOf: r.user_id === me.id ? null : r.user_id, ticketId: r.ticket_id, code: r.code, title: r.title, templateName: r.template_name,
            amount: money ? formatMoney(r.data[money.id]) : null,
            buttons: r.kind === 'supplement' ? [] : (node?.buttons ?? []),
            needsInput: r.kind === 'supplement' || def.fields.some((f) => f.fillAt.includes(r.node_id)),
          };
        }),
        tickets: mine.rows.map((t) => ({ ...brief(t), templateName: t.template_name, waiting: t.waiting, since: iso(t.node_since), updatedAt: iso(t.updated_at) })),
      };
    });
  }

  @Get('tickets')
  list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const q = parse(listQuery, query);
    return asActor(this.db, user, async (c, me) => {
      const { where, args } = listFilter(q, me);
      const total = await c.query(`SELECT count(*)::int n FROM tickets t JOIN templates tp ON tp.id = t.template_id WHERE ${where}`, args);
      const { rows } = await c.query(
        `SELECT t.*, tp.name template_name,
           (SELECT jsonb_agg(jsonb_build_object('userId', k.user_id, 'dueAt', k.due_at)) FROM tasks k WHERE k.ticket_id = t.id AND k.status = 'open') open_tasks
         FROM tickets t JOIN templates tp ON tp.id = t.template_id WHERE ${where}
         ORDER BY coalesce(t.submitted_at, t.created_at) DESC, t.id LIMIT 50 OFFSET ${(q.page - 1) * 50}`,
        args,
      );
      return {
        total: total.rows[0].n,
        page: q.page,
        items: rows.map((t) => ({
          ...brief(t), templateName: t.template_name, creatorId: t.creator_id, submittedAt: iso(t.submitted_at), since: iso(t.node_since),
          waiting: (t.open_tasks ?? []).map((k: any) => k.userId),
          overdue: (t.open_tasks ?? []).some((k: any) => k.dueAt && new Date(k.dueAt) < new Date()),
        })),
      };
    });
  }

  @Post('tickets')
  create(@CurrentUser() user: AuthUser, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const b = parse(z.object({ templateId: z.string() }), body);
    return asActor(this.db, user, (c, me) => once(c, me, key, ['create', b], () => this.newDraft(c, me, b.templateId, {})));
  }

  private async newDraft(c: Tx, me: Actor, templateId: string, values: Data) {
    const t = await getTemplate(c, templateId);
    if (t.status !== 'active') throw conflict('NOT_ACTIVE', 'Quy trình này chưa mở hoặc đang tạm dừng.');
    if (!canStart(me, t)) throw forbidden('Phòng ban của bạn không dùng quy trình này.');
    const { rows } = await c.query(
      `INSERT INTO tickets (tenant_id, template_id, version_id, title, status, creator_id, draft_data) VALUES ($1, $2, $3, $4, 'draft', $5, $6) RETURNING id`,
      [me.tenantId, t.id, t.version_id, t.name, me.id, JSON.stringify(values)],
    );
    return { id: rows[0].id as string };
  }

  @Get('tickets/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') ticketId: string) {
    return asActor(this.db, user, async (c, me) => {
      const t = await getTicket(c, me, ticketId);
      const tasks = (await c.query("SELECT * FROM tasks WHERE ticket_id = $1 AND status = 'open' ORDER BY opened_at", [t.id])).rows;
      const history = (await c.query('SELECT * FROM history WHERE ticket_id = $1 ORDER BY id', [t.id])).rows;
      const comments = (await c.query('SELECT * FROM comments WHERE ticket_id = $1 ORDER BY created_at', [t.id])).rows;
      const files = (await c.query('SELECT * FROM files WHERE ticket_id = $1 ORDER BY created_at', [t.id])).rows;
      const mine = tasks.find((k) => k.user_id === me.id) ?? (await this.behalfTask(c, t, me));
      const open = t.status === 'running' || t.status === 'needs_info';
      const manages = canManage(me, t);
      return {
        ...brief(t), templateId: t.template_id, templateName: t.template_name, creatorId: t.creator_id, ownerId: t.owner_id,
        submittedAt: iso(t.submitted_at), finishedAt: iso(t.finished_at), since: iso(t.node_since),
        definition: t.definition, data: t.state?.data ?? fitDraft(t.definition, t.draft_data, await loadOrg(c)),
        tasks: tasks.map(taskView), myTask: mine ? { ...taskView(mine), onBehalfOf: mine.user_id === me.id ? null : mine.user_id } : null,
        history: history.map((r) => ({ id: r.id, at: iso(r.at), type: r.type, userId: r.user_id, nodeId: r.node_id, nodeName: r.node_name, button: r.button, reason: r.reason, details: r.details, signatureId: r.signature_id })),
        comments: comments.map((r) => ({ id: r.id, userId: r.user_id, body: r.body, fileIds: r.file_ids, createdAt: iso(r.created_at) })),
        files: files.map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, uploadedBy: f.uploaded_by, createdAt: iso(f.created_at) })),
        can: {
          withdraw: open && t.creator_id === me.id && !t.state!.progressed && !Object.keys(t.state!.completions).length && !t.state!.slots.some((s) => s.status === 'done'),
          manage: open && manages,
          copy: t.status !== 'draft' && t.creator_id === me.id,
        },
      };
    });
  }

  @Put('tickets/:id/draft')
  saveDraft(@CurrentUser() user: AuthUser, @Param('id') ticketId: string, @Body() body: unknown) {
    const b = parse(z.object({ data }), body);
    return asActor(this.db, user, async (c, me) => {
      const t = await this.ownDraft(c, me, ticketId);
      const next = checkData(t.definition, startId(t.definition), {}, known(t.definition, b.data), await loadOrg(c), { complete: false });
      await attachFiles(c, t, b.data, me);
      await c.query('UPDATE tickets SET draft_data = $2, updated_at = now() WHERE id = $1', [t.id, JSON.stringify(next)]);
      return { ok: true };
    });
  }

  private async ownDraft(c: Tx, me: Actor, ticketId: string) {
    const t = await getTicket(c, me, ticketId, true);
    if (t.status !== 'draft') throw conflict('ALREADY_SENT', 'Phiếu này đã được gửi.');
    return t;
  }

  @HttpCode(200)
  @Post('tickets/:id/submit')
  submit(@CurrentUser() user: AuthUser, @Param('id') ticketId: string, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const b = parse(z.object({ data }), body);
    return asActor(this.db, user, (c, me) =>
      once(c, me, key, ['submit', ticketId, b], async () => {
        await orgLock(c, me.tenantId, 'shared');
        const t = await this.ownDraft(c, me, ticketId);
        const template = await getTemplate(c, t.template_id);
        if (template.status !== 'active') throw conflict('NOT_ACTIVE', 'Quy trình này đang tạm dừng.');
        if (!canStart(me, template)) throw forbidden('Phòng ban của bạn không dùng quy trình này.');
        const org = await loadOrg(c);
        const r = start(t.definition, known(t.definition, b.data), { org, creatorId: me.id, ownerId: t.owner_id });
        await attachFiles(c, t, b.data, me);
        t.code = await nextCode(c, me.tenantId, t.template_id, template.code);
        await c.query("UPDATE tickets SET code = $2, version_id = $3, submitted_at = now(), draft_data = '{}' WHERE id = $1", [t.id, t.code, template.version_id]);
        await applyResult(c, t, r, org, { type: 'submit', userId: me.id });
        return brief(t);
      }),
    );
  }

  /** Khóa dòng phiếu, chạy engine, lưu kết quả. */
  private change(user: AuthUser, ticketId: string, key: string | undefined, request: unknown, taskId: string | undefined, build: (c: Tx, t: TicketRow, me: Actor) => Promise<Action>) {
    return asActor(this.db, user, (c, me) =>
      once(c, me, key, [ticketId, request], async () => {
        await orgLock(c, me.tenantId, 'shared');
        const t = await getTicket(c, me, ticketId, true).catch(async (e) => {
          await this.coveredBefore(c, me, ticketId, taskId);
          throw e;
        });
        if (!t.state) throw conflict('NOT_SENT', 'Phiếu này chưa được gửi.');
        const action = await build(c, t, me);
        const org = await loadOrg(c);
        const ctx: Context = { org, creatorId: t.creator_id, ownerId: t.owner_id };
        const r = act(t.definition, t.state, action, ctx);
        if ('data' in action && action.data) await attachFiles(c, t, action.data, me);
        await applyResult(c, t, r, org, action);
        return brief(t);
      }),
    );
  }

  /** Màn hình người dùng có thể đã cũ: việc phải còn mở và đúng là việc họ đang nhìn thấy. */
  /** Người làm thay mở phiếu rồi người vắng xử lý trước: họ không còn xem được phiếu, nhưng phải biết vì sao. */
  private async coveredBefore(c: Tx, me: Actor, ticketId: string, taskId: string | undefined) {
    if (!taskId) return;
    const { rowCount } = await c.query(`SELECT 1 FROM tasks k WHERE k.id::text = $2 AND k.ticket_id::text = $3 AND k.status <> 'open' AND k.user_id IN ${COVERED}`, [me.id, taskId, ticketId]);
    if (rowCount) await this.handledBy(c, ticketId);
  }

  private async handledBy(c: Tx, ticketId: string): Promise<never> {
    const last = (await c.query('SELECT u.name FROM history h JOIN org_users u ON u.id = h.user_id WHERE h.ticket_id = $1 ORDER BY h.id DESC LIMIT 1', [ticketId])).rows[0];
    throw conflict('ALREADY_HANDLED', `Phiếu đã được ${last?.name ?? 'người khác'} xử lý. Màn hình sẽ tải lại.`);
  }

  private async behalfTask(c: Tx, t: TicketRow, me: Actor, taskId?: string) {
    const { rows } = await c.query(
      `SELECT k.* FROM tasks k JOIN tickets t ON t.id = k.ticket_id WHERE t.id = $2 AND ($3::text IS NULL OR k.id::text = $3) AND ${BEHALF} ORDER BY k.opened_at LIMIT 1`,
      [me.id, t.id, taskId ?? null],
    );
    return rows[0];
  }

  /** Trả về người giữ việc: chính họ, hoặc người mà họ đang làm thay. */
  private async myOpenTask(c: Tx, t: TicketRow, me: Actor, taskId: string | undefined): Promise<string> {
    const { rows } = await c.query("SELECT id, status FROM tasks WHERE ticket_id = $1 AND user_id = $2 ORDER BY opened_at DESC", [t.id, me.id]);
    if (rows.some((k) => k.status === 'open' && k.id === taskId)) return me.id;
    const behalf = taskId ? await this.behalfTask(c, t, me, taskId) : undefined;
    if (behalf) return behalf.user_id;
    if (!rows.length) throw new EngineError('NOT_ASSIGNED', 'Việc này không chờ bạn xử lý.');
    return this.handledBy(c, t.id);
  }

  @HttpCode(200)
  @Post('tickets/:id/act')
  act(@CurrentUser() user: AuthUser, @Param('id') ticketId: string, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const b = parse(z.object({ taskId: z.string().optional(), buttonId: z.string(), data: data.optional(), reason }), body);
    return this.change(user, ticketId, key, ['act', b], b.taskId, async (c, t, me) => {
      const holder = await this.myOpenTask(c, t, me, b.taskId);
      return { type: 'button', userId: holder, ...(holder === me.id ? {} : { by: me.id }), buttonId: b.buttonId, data: b.data, reason: b.reason };
    });
  }

  @HttpCode(200)
  @Post('tickets/:id/resubmit')
  resubmit(@CurrentUser() user: AuthUser, @Param('id') ticketId: string, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const b = parse(z.object({ taskId: z.string().optional(), data }), body);
    return this.change(user, ticketId, key, ['resubmit', b], b.taskId, async (c, t, me) => {
      await this.myOpenTask(c, t, me, b.taskId);
      return { type: 'resubmit', userId: me.id, data: b.data };
    });
  }

  @HttpCode(200)
  @Post('tickets/:id/withdraw')
  withdraw(@CurrentUser() user: AuthUser, @Param('id') ticketId: string, @Headers('idempotency-key') key?: string) {
    return this.change(user, ticketId, key, ['withdraw'], undefined, async (_c, _t, me) => ({ type: 'withdraw', userId: me.id }));
  }

  @HttpCode(200)
  @Post('tickets/:id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') ticketId: string, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const b = parse(z.object({ reason: z.string().max(2000) }), body);
    return this.change(user, ticketId, key, ['cancel', b], undefined, async (_c, t, me) => {
      if (!canManage(me, t)) throw forbidden('Chỉ người phụ trách và Quản trị mới hủy được phiếu.');
      return { type: 'cancel', userId: me.id, reason: b.reason };
    });
  }

  @HttpCode(200)
  @Post('tickets/:id/reassign')
  reassign(@CurrentUser() user: AuthUser, @Param('id') ticketId: string, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const b = parse(z.object({ from: z.uuid(), to: z.uuid() }), body);
    return this.change(user, ticketId, key, ['reassign', b], undefined, async (_c, t, me) => {
      if (!canManage(me, t)) throw forbidden('Chỉ người phụ trách và Quản trị mới đổi được người xử lý.');
      return { type: 'reassign', userId: me.id, ...b };
    });
  }

  @Post('tickets/:id/copy')
  copy(@CurrentUser() user: AuthUser, @Param('id') ticketId: string, @Headers('idempotency-key') key?: string) {
    return asActor(this.db, user, (c, me) =>
      once(c, me, key, ['copy', ticketId], async () => {
        const t = await getTicket(c, me, ticketId);
        if (t.creator_id !== me.id) throw forbidden('Chỉ người tạo mới tạo lại được từ phiếu này.');
        const current = (await c.query('SELECT v.definition FROM templates tp JOIN template_versions v ON v.id = tp.version_id WHERE tp.id = $1', [t.template_id])).rows[0].definition as Definition;
        const values = fitDraft(current, t.state?.data ?? t.draft_data, await loadOrg(c));
        for (const f of current.fields) if (f.type === 'file') delete values[f.id];
        return this.newDraft(c, me, t.template_id, values);
      }),
    );
  }

  @Post('tickets/:id/comments')
  comment(@CurrentUser() user: AuthUser, @Param('id') ticketId: string, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const b = parse(
      z.object({ body: z.string().trim().min(1, 'Hãy nhập nội dung.').max(5000), mentions: z.array(z.uuid()).max(50).default([]), fileIds: z.array(z.uuid()).max(10).default([]) }),
      body,
    );
    return asActor(this.db, user, (c, me) =>
      once(c, me, key, ['comment', ticketId, b], async () => {
        const t = await getTicket(c, me, ticketId);
        if (t.status === 'draft') throw conflict('NOT_SENT', 'Phiếu này chưa được gửi.');
        const mentioned = (await c.query("SELECT id FROM org_users WHERE id = ANY($1) AND status <> 'locked'", [b.mentions])).rows.map((r) => r.id as string);
        await attachFiles(c, t, b.fileIds, me);
        const { rows } = await c.query('INSERT INTO comments (tenant_id, ticket_id, user_id, body, file_ids) VALUES ($1, $2, $3, $4, $5) RETURNING id', [me.tenantId, t.id, me.id, b.body, b.fileIds]);
        for (const userId of mentioned) {
          await c.query(
            'INSERT INTO viewers (tenant_id, ticket_id, user_id, follows) VALUES ($1, $2, $3, true) ON CONFLICT (ticket_id, user_id) DO UPDATE SET follows = true',
            [me.tenantId, t.id, userId],
          );
        }
        const followers = (await c.query('SELECT user_id FROM viewers WHERE ticket_id = $1 AND follows', [t.id])).rows.map((r) => r.user_id as string);
        const base = { ticketId: t.id, ticketCode: t.code!, title: t.title, body: `${me.name}: ${b.body.slice(0, 200)}` };
        await notify(c, me.tenantId, { ...base, type: 'mentioned', userIds: mentioned }, me.id);
        await notify(c, me.tenantId, { ...base, type: 'commented', userIds: [t.creator_id, ...followers].filter((x) => !mentioned.includes(x)) }, me.id);
        return { id: rows[0].id as string };
      }),
    );
  }
}

const startId = (d: Definition) => d.nodes.find((n) => n.type === 'start')!.id;
/** Phiếu nháp luôn theo phiên bản mới nhất của quy trình: bỏ giá trị của trường không còn điền lúc tạo phiếu. */
const known = (d: Definition, values: Data): Data =>
  Object.fromEntries(Object.entries(values).filter(([id]) => d.fields.some((f) => f.id === id && f.fillAt.includes(startId(d)))));
/** Như trên, và bỏ cả giá trị không còn hợp vì trường đã đổi kiểu hoặc đổi lựa chọn. */
function fitDraft(d: Definition, source: Data, org: Org): Data {
  const out: Data = {};
  for (const [id, v] of Object.entries(known(d, source))) {
    if (v == null) continue;
    try {
      out[id] = checkData(d, startId(d), {}, { [id]: v }, org, { complete: false })[id];
    } catch (e) {
      if (!(e instanceof EngineError)) throw e;
    }
  }
  return out;
}

export const listQuery = z.object({
  scope: z.enum(['mine', 'todo', 'all']).default('all'),
  templateId: z.uuid().optional(),
  status: z.enum(['draft', 'running', 'needs_info', 'completed', 'rejected', 'cancelled', 'open']).optional(),
  nodeId: z.string().max(80).optional(),
  overdue: z.enum(['1']).optional(),
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export function listFilter(q: z.infer<typeof listQuery>, me: Actor) {
  const args: unknown[] = [me.id, me.role === 'admin'];
  const where = [VISIBLE];
  const add = (sql: string, v: unknown) => {
    args.push(v);
    where.push(sql.replaceAll('?', `$${args.length}`));
  };
  if (q.scope === 'mine') where.push('t.creator_id = $1');
  else where.push("t.status <> 'draft'");
  if (q.scope === 'todo') where.push(`EXISTS (SELECT 1 FROM tasks k WHERE k.ticket_id = t.id AND k.status = 'open' AND (k.user_id = $1 OR ${BEHALF}))`);
  if (q.templateId) add('t.template_id = ?', q.templateId);
  if (q.status === 'open') where.push("t.status IN ('running', 'needs_info')");
  else if (q.status) add('t.status = ?', q.status);
  if (q.nodeId) add("(t.node_id = ? AND t.status IN ('running', 'needs_info'))", q.nodeId);
  if (q.overdue) where.push("EXISTS (SELECT 1 FROM tasks k WHERE k.ticket_id = t.id AND k.status = 'open' AND k.due_at < now())");
  if (q.q) add('(t.title ILIKE ? OR t.code ILIKE ?)', `%${q.q.replace(/[\\%_]/g, '\\$&')}%`);
  return { where: where.join(' AND '), args };
}
