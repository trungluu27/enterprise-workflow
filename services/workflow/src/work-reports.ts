import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { formatDate, isDate, isWorkingDay, shiftDate, vnDate, vnTime, type Calendar } from '@ew/engine';
import { conflict, CurrentUser, Db, forbidden, idOf, invalid, notFound, parse, type AuthUser, type Tx } from '@ew/platform';
import { z } from 'zod';
import { asActor, loadCalendar, notify, type Actor } from './org';

interface Setting {
  department_id: string;
  tenant_id: string;
  enabled: boolean;
  frequency: 'day' | 'week';
  due_time: string;
  due_weekday: number;
  enabled_at: Date;
}

interface Period {
  start: string;
  end: string;
  /** Hạn của kỳ trước; việc xử lý từ lúc đó được tính vào kỳ này. */
  from: Date;
  dueAt: Date;
}

/**
 * Kỳ báo cáo đang mở. Báo cáo ngày: hôm nay, nếu là ngày làm việc. Báo cáo tuần: bảy ngày kết thúc ở ngày hạn nộp kế tiếp,
 * nên hạn sáng thứ Hai là báo cáo cho tuần vừa qua. Ngày hạn trùng ngày nghỉ thì lùi về ngày làm việc liền trước.
 */
export function currentPeriod(cal: Calendar, s: Pick<Setting, 'frequency' | 'due_time' | 'due_weekday'>, now: Date): Period | null {
  const today = vnDate(now);
  if (s.frequency === 'day') {
    if (!isWorkingDay(cal, today)) return null;
    let before = shiftDate(today, -1);
    for (let i = 0; i < 30 && !isWorkingDay(cal, before); i++) before = shiftDate(before, -1);
    return { start: today, end: today, from: vnTime(before, s.due_time), dueAt: vnTime(today, s.due_time) };
  }
  const deadline = (end: string) => {
    for (let i = 0; i < 7; i++) if (isWorkingDay(cal, shiftDate(end, -i))) return vnTime(shiftDate(end, -i), s.due_time);
    return null;
  };
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
  const next = shiftDate(today, (s.due_weekday - weekday + 7) % 7);
  for (const end of [next, shiftDate(next, 7)]) {
    const dueAt = deadline(end);
    if (dueAt && dueAt > now) return { start: shiftDate(end, -6), end, from: deadline(shiftDate(end, -7)) ?? vnTime(shiftDate(end, -7), s.due_time), dueAt };
  }
  return null;
}

const periodText = (r: { period_start: string; period_end: string }) =>
  r.period_start === r.period_end ? `ngày ${formatDate(r.period_start)}` : `tuần ${formatDate(r.period_start)} tới ${formatDate(r.period_end)}`;

/** Người còn phải nộp: đang hoạt động, còn ở phòng đó và không phải trưởng phòng. Cần bảng r, u, dep. */
const OWES = `r.submitted_at IS NULL AND r.closed_at IS NULL AND u.status = 'active' AND u.department_id = r.department_id AND u.id IS DISTINCT FROM dep.head_id`;
const REPORTS = 'work_reports r JOIN org_users u ON u.id = r.user_id JOIN org_departments dep ON dep.id = r.department_id AND NOT dep.deleted';

/** Tạo báo cáo của kỳ hiện tại, nhắc trước hạn một giờ, rồi báo người quên nộp và trưởng phòng. */
export async function scanReports(db: Db, now = new Date()) {
  const departments = await db.system(async (c) => (await c.query<Setting>('SELECT department_id, tenant_id FROM report_settings WHERE enabled')).rows);
  for (const { department_id, tenant_id } of departments) {
    await db.tenant(tenant_id, async (c) => {
      // Đọc lại và khóa cài đặt, để không tạo theo lịch vừa bị đổi.
      const s = (await c.query<Setting>('SELECT * FROM report_settings WHERE department_id = $1 AND enabled FOR UPDATE', [department_id])).rows[0];
      const p = s && currentPeriod(await loadCalendar(c), s, now);
      if (!p || now >= p.dueAt || s.enabled_at >= p.dueAt) return;
      // Người chuyển phòng giữa kỳ: báo cáo chưa nộp đi theo họ sang phòng mới, giữ nguyên chữ đã viết.
      await c.query(
        `INSERT INTO work_reports (tenant_id, user_id, department_id, period_start, period_end, due_at, covers_from)
         SELECT $1, u.id, $2, $3, $4, $5, $6 FROM org_users u JOIN org_departments dep ON dep.id = u.department_id AND NOT dep.deleted
         WHERE u.department_id = $2 AND u.status = 'active' AND u.id IS DISTINCT FROM dep.head_id
         ON CONFLICT (user_id, period_start, period_end) DO UPDATE
           SET department_id = EXCLUDED.department_id, due_at = EXCLUDED.due_at, covers_from = EXCLUDED.covers_from, closed_at = NULL, reminded_at = NULL, missed_at = NULL
           WHERE work_reports.submitted_at IS NULL AND (work_reports.closed_at IS NOT NULL OR work_reports.department_id <> EXCLUDED.department_id)`,
        [tenant_id, department_id, p.start, p.end, p.dueAt, p.from],
      );
    });
  }

  await db.system(async (c) => {
    // Đã rời phòng, đã lên trưởng phòng hoặc bị khóa thì không còn nợ báo cáo chưa tới hạn.
    await c.query(
      `UPDATE work_reports w SET closed_at = $1 WHERE w.submitted_at IS NULL AND w.closed_at IS NULL AND w.missed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM ${REPORTS} WHERE r.id = w.id AND ${OWES})`,
      [now],
    );
    const base = { ticketId: null, ticketCode: null };
    const soon = await c.query(
      `SELECT r.* FROM ${REPORTS} WHERE ${OWES} AND r.reminded_at IS NULL AND r.missed_at IS NULL AND r.due_at > $1 AND r.due_at <= $1::timestamptz + interval '1 hour'
       LIMIT 1000 FOR UPDATE OF r SKIP LOCKED`,
      [now],
    );
    for (const r of soon.rows) {
      await notify(c, r.tenant_id, { ...base, type: 'report_due', userIds: [r.user_id], link: `/bao-cao/${r.id}`, title: `Báo cáo ${periodText(r)}`, body: 'Sắp tới hạn nộp báo cáo công việc' });
      await c.query('UPDATE work_reports SET reminded_at = $2 WHERE id = $1', [r.id, now]);
    }
    const missed = await c.query(`SELECT r.*, dep.name department, dep.head_id FROM ${REPORTS} WHERE ${OWES} AND r.missed_at IS NULL AND r.due_at <= $1 LIMIT 1000 FOR UPDATE OF r SKIP LOCKED`, [now]);
    const groups = new Map<string, any>();
    for (const r of missed.rows) {
      await notify(c, r.tenant_id, { ...base, type: 'report_missed', userIds: [r.user_id], link: `/bao-cao/${r.id}`, title: `Báo cáo ${periodText(r)}`, body: 'Bạn chưa nộp báo cáo công việc' });
      await c.query('UPDATE work_reports SET missed_at = $2 WHERE id = $1', [r.id, now]);
      groups.set(`${r.department_id}:${r.period_end}`, r);
    }
    for (const r of groups.values()) {
      const first = await c.query('INSERT INTO report_notices (department_id, period_end, tenant_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [r.department_id, r.period_end, r.tenant_id]);
      if (!first.rowCount || !r.head_id) continue;
      const { n } = (await c.query(`SELECT count(*)::int n FROM ${REPORTS} WHERE ${OWES} AND r.department_id = $1 AND r.period_end = $2`, [r.department_id, r.period_end])).rows[0];
      await notify(c, r.tenant_id, {
        ...base, type: 'report_missing', userIds: [r.head_id], link: `/bao-cao?tab=phong&phong=${r.department_id}&ngay=${r.period_end}`,
        title: `Báo cáo ${periodText(r)}`, body: `${r.department}: ${n} người chưa nộp báo cáo`,
      });
    }
  });
}

/** Phiếu người này đã xử lý trong kỳ, gồm cả việc làm thay. Phần làm sau khi đã nộp báo cáo trước cũng được tính vào kỳ này. */
async function handledItems(c: Tx, r: { id: string; user_id: string; covers_from: Date; due_at: Date; period_end: string }) {
  const last = (await c.query('SELECT submitted_at FROM work_reports WHERE user_id = $1 AND period_end < $2 AND submitted_at IS NOT NULL ORDER BY period_end DESC LIMIT 1', [r.user_id, r.period_end])).rows[0];
  const from = last && last.submitted_at < r.covers_from && last.submitted_at > new Date(r.covers_from.getTime() - 8 * 86_400_000) ? last.submitted_at : r.covers_from;
  const { rows } = await c.query(
    `SELECT t.id, t.code, t.title, string_agg(DISTINCT k.name, ', ') steps FROM tasks k JOIN tickets t ON t.id = k.ticket_id
     WHERE k.status = 'done' AND coalesce(k.done_by, k.user_id) = $1 AND k.closed_at >= $2 AND k.closed_at < $3
     GROUP BY t.id ORDER BY max(k.closed_at) LIMIT 200`,
    [r.user_id, from, r.due_at],
  );
  return rows.map((x) => ({ ticketId: x.id as string, code: x.code as string, title: x.title as string, steps: x.steps as string }));
}

const view = (r: any) => ({
  id: r.id, userId: r.user_id, departmentId: r.department_id, periodStart: r.period_start, periodEnd: r.period_end, dueAt: r.due_at.toISOString(),
  status: r.submitted_at ? 'submitted' : 'pending', submittedAt: r.submitted_at?.toISOString() ?? null, late: (r.submitted_at ?? new Date()) > r.due_at,
});
const content = (r: any) => ({ ...view(r), done: r.done, blocked: r.blocked, plan: r.plan, excluded: r.excluded });

const text = z.string().max(10_000, 'Nội dung quá dài.').transform((s) => s.trim());
const bodySchema = z.object({ done: text, blocked: text, plan: text, excluded: z.array(z.uuid()).max(500).default([]) });
/** shown: các phiếu người nộp đang thấy. Phiếu xử lý thêm sau khi mở form không tự lọt vào báo cáo. */
const submitSchema = bodySchema.extend({ shown: z.array(z.uuid()).max(500).default([]) });

@Controller('work-reports')
export class WorkReportsController {
  constructor(@Inject(Db) private db: Db) {}

  @Get('mine')
  mine(@CurrentUser() user: AuthUser) {
    return asActor(this.db, user, async (c, me) => ({
      items: (await c.query('SELECT * FROM work_reports WHERE user_id = $1 AND (submitted_at IS NOT NULL OR closed_at IS NULL) ORDER BY (submitted_at IS NULL) DESC, period_start DESC LIMIT 60', [me.id])).rows.map(view),
    }));
  }

  /** Các phòng ban mà người này đọc được báo cáo, kèm cài đặt. */
  @Get('departments')
  departments(@CurrentUser() user: AuthUser) {
    return asActor(this.db, user, async (c, me) => {
      const { rows } = await c.query(
        `SELECT dep.id, dep.name, s.enabled, s.frequency, s.due_time, s.due_weekday FROM org_departments dep LEFT JOIN report_settings s ON s.department_id = dep.id
         WHERE NOT dep.deleted AND ($1 OR dep.head_id = $2) ORDER BY dep.name`,
        [me.role === 'admin', me.id],
      );
      return rows.map((r) => ({
        id: r.id, name: r.name, setting: { enabled: r.enabled ?? false, frequency: r.frequency ?? 'day', dueTime: r.due_time ?? '17:00', dueWeekday: r.due_weekday ?? 5 },
      }));
    });
  }

  private async leads(c: Tx, me: Actor, departmentId: string) {
    const d = (await c.query('SELECT head_id FROM org_departments WHERE id = $1 AND NOT deleted', [idOf(departmentId, 'phòng ban')])).rows[0];
    return d ? me.role === 'admin' || d.head_id === me.id : null;
  }

  @Put('settings/:departmentId')
  settings(@CurrentUser() user: AuthUser, @Param('departmentId') departmentId: string, @Body() body: unknown) {
    const b = parse(
      z.object({
        enabled: z.boolean(), frequency: z.enum(['day', 'week']),
        dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ hạn nộp không hợp lệ.').refine((t) => t !== '00:00', 'Hạn nộp phải sau 00:00. Muốn nộp cuối ngày hãy chọn 23:59.'), dueWeekday: z.number().int().min(1).max(7),
      }),
      body,
    );
    return asActor(this.db, user, async (c, me) => {
      const leads = await this.leads(c, me, departmentId);
      if (leads === null) throw notFound('phòng ban');
      if (!leads) throw forbidden('Chỉ Quản trị và trưởng phòng mới cài được báo cáo của phòng.');
      const old = (await c.query<Setting>('SELECT * FROM report_settings WHERE department_id = $1 FOR UPDATE', [departmentId])).rows[0];
      if (old && old.enabled === b.enabled && old.frequency === b.frequency && old.due_time === b.dueTime && old.due_weekday === b.dueWeekday) return { ok: true };
      await c.query(
        `INSERT INTO report_settings (department_id, tenant_id, enabled, frequency, due_time, due_weekday) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (department_id) DO UPDATE SET enabled = $3, frequency = $4, due_time = $5, due_weekday = $6,
           enabled_at = CASE WHEN report_settings.enabled THEN report_settings.enabled_at ELSE now() END`,
        [departmentId, me.tenantId, b.enabled, b.frequency, b.dueTime, b.dueWeekday],
      );
      if (!old?.enabled) return { ok: true };
      // Báo cáo chưa tới hạn không bao giờ bị xóa, vì có thể có người đang viết.
      if (!b.enabled || old.frequency !== b.frequency) {
        await c.query('UPDATE work_reports SET closed_at = now() WHERE department_id = $1 AND submitted_at IS NULL AND closed_at IS NULL AND due_at > now()', [departmentId]);
        return { ok: true };
      }
      // Chỉ đổi giờ hoặc thứ: dời hạn của báo cáo đang mở cho cả phòng như nhau.
      const p = currentPeriod(await loadCalendar(c), { frequency: b.frequency, due_time: b.dueTime, due_weekday: b.dueWeekday }, new Date());
      if (p && p.dueAt > new Date()) {
        await c.query(
          `UPDATE work_reports w SET period_start = $2, period_end = $3, due_at = $4, reminded_at = NULL
           WHERE w.department_id = $1 AND w.submitted_at IS NULL AND w.closed_at IS NULL AND w.due_at > now()
             AND NOT EXISTS (SELECT 1 FROM work_reports o WHERE o.user_id = w.user_id AND o.id <> w.id AND o.period_start = $2 AND o.period_end = $3)`,
          [departmentId, p.start, p.end, p.dueAt],
        );
      }
      return { ok: true };
    });
  }

  /** Báo cáo của cả phòng trong kỳ chứa ngày được chọn. */
  @Get('team')
  team(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const q = parse(z.object({ departmentId: z.string(), date: z.string().refine(isDate, 'Ngày không hợp lệ.') }), query);
    return asActor(this.db, user, async (c, me) => {
      if (!(await this.leads(c, me, q.departmentId))) throw notFound('phòng ban');
      const { rows } = await c.query(
        `SELECT r.* FROM work_reports r JOIN org_users u ON u.id = r.user_id WHERE r.department_id = $1 AND r.period_start <= $2 AND r.period_end >= $2
           AND (r.submitted_at IS NOT NULL OR (r.closed_at IS NULL AND u.status = 'active')) ORDER BY (r.submitted_at IS NULL), u.name`,
        [q.departmentId, q.date],
      );
      // Nháp chưa nộp thì chỉ hiện tình trạng, không hiện nội dung.
      return { reports: rows.map((r) => (r.submitted_at ? { ...content(r), excluded: [], items: r.items ?? [] } : { ...view(r), done: '', blocked: '', plan: '', items: [] })) };
    });
  }

  private async own(c: Tx, me: Actor, id: string) {
    const r = (await c.query('SELECT * FROM work_reports WHERE id = $1 AND user_id = $2 FOR UPDATE', [idOf(id, 'báo cáo'), me.id])).rows[0];
    if (!r) throw notFound('báo cáo');
    return r;
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return asActor(this.db, user, async (c, me) => {
      const r = (await c.query('SELECT * FROM work_reports WHERE id = $1', [idOf(id, 'báo cáo')])).rows[0];
      if (!r) throw notFound('báo cáo');
      const mine = r.user_id === me.id;
      if (!mine && !(await this.leads(c, me, r.department_id))) throw notFound('báo cáo');
      if (!mine && !r.submitted_at) return { ...view(r), done: '', blocked: '', plan: '', excluded: [], items: [], editable: false };
      // Người nộp thấy cả phiếu đã bỏ để có thể thêm lại; người đọc chỉ thấy bản đã chốt.
      const editable = mine && (!r.submitted_at || r.due_at > new Date());
      return { ...content(r), excluded: mine ? r.excluded : [], items: editable ? await handledItems(c, r) : (r.items ?? []), editable };
    });
  }

  @Put(':id/draft')
  draft(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(bodySchema, body);
    return asActor(this.db, user, async (c, me) => {
      const r = await this.own(c, me, id);
      if (r.submitted_at) throw conflict('ALREADY_SENT', 'Báo cáo này đã nộp. Bấm Nộp lại để cập nhật.');
      await c.query('UPDATE work_reports SET done = $2, blocked = $3, plan = $4, excluded = $5, updated_at = now() WHERE id = $1', [r.id, b.done, b.blocked, b.plan, b.excluded]);
      return { ok: true };
    });
  }

  @HttpCode(200)
  @Post(':id/submit')
  submit(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(submitSchema, body);
    return asActor(this.db, user, async (c, me) => {
      const r = await this.own(c, me, id);
      if (r.submitted_at && r.due_at <= new Date()) throw conflict('LOCKED', 'Đã quá hạn nên không sửa được báo cáo đã nộp.');
      const items = (await handledItems(c, r)).filter((x) => b.shown.includes(x.ticketId) && !b.excluded.includes(x.ticketId));
      if (!b.done && !items.length) throw invalid('Hãy ghi những việc bạn đã làm.');
      const { rows } = await c.query(
        'UPDATE work_reports SET done = $2, blocked = $3, plan = $4, excluded = $5, items = $6, submitted_at = now(), updated_at = now() WHERE id = $1 RETURNING *',
        [r.id, b.done, b.blocked, b.plan, b.excluded, JSON.stringify(items)],
      );
      return view(rows[0]);
    });
  }
}
