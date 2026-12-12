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

/** Kỳ báo cáo chứa thời điểm này; null nếu là ngày nghỉ hoặc cả tuần nghỉ. */
export function currentPeriod(cal: Calendar, s: Pick<Setting, 'frequency' | 'due_time' | 'due_weekday'>, now: Date) {
  const today = vnDate(now);
  if (s.frequency === 'day') return isWorkingDay(cal, today) ? { start: today, end: today, dueAt: vnTime(today, s.due_time) } : null;
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
  const monday = shiftDate(today, 1 - weekday);
  for (let i = s.due_weekday - 1; i >= 0; i--) {
    const day = shiftDate(monday, i);
    if (isWorkingDay(cal, day)) return { start: monday, end: shiftDate(monday, 6), dueAt: vnTime(day, s.due_time) };
  }
  return null;
}

const periodText = (r: { period_start: string; period_end: string }) =>
  r.period_start === r.period_end ? `ngày ${formatDate(r.period_start)}` : `tuần ${formatDate(r.period_start)} tới ${formatDate(r.period_end)}`;

/** Tạo báo cáo của kỳ hiện tại, nhắc trước hạn một giờ, rồi báo người quên nộp và trưởng phòng. */
export async function scanReports(db: Db, now = new Date()) {
  const settings = await db.system(async (c) => (await c.query<Setting>('SELECT * FROM report_settings WHERE enabled')).rows);
  for (const s of settings) {
    await db.tenant(s.tenant_id, async (c) => {
      const p = currentPeriod(await loadCalendar(c), s, now);
      if (!p || now >= p.dueAt || s.enabled_at >= p.dueAt) return;
      await c.query(
        `INSERT INTO work_reports (tenant_id, user_id, department_id, period_start, period_end, due_at)
         SELECT $1, u.id, $2, $3, $4, $5 FROM org_users u JOIN org_departments dep ON dep.id = u.department_id AND NOT dep.deleted
         WHERE u.department_id = $2 AND u.status = 'active' AND u.id IS DISTINCT FROM dep.head_id
         ON CONFLICT DO NOTHING`,
        [s.tenant_id, s.department_id, p.start, p.end, p.dueAt],
      );
    });
  }

  await db.system(async (c) => {
    const soon = await c.query(
      `SELECT r.* FROM work_reports r JOIN org_users u ON u.id = r.user_id AND u.status = 'active'
       WHERE r.submitted_at IS NULL AND r.reminded_at IS NULL AND r.missed_at IS NULL AND r.due_at > $1 AND r.due_at <= $1::timestamptz + interval '1 hour'
       LIMIT 1000 FOR UPDATE OF r SKIP LOCKED`,
      [now],
    );
    const base = { ticketId: null, ticketCode: null };
    for (const r of soon.rows) {
      const body = 'Sắp tới hạn nộp báo cáo công việc';
      await notify(c, r.tenant_id, { ...base, type: 'report_due', userIds: [r.user_id], link: `/bao-cao/${r.id}`, title: `Báo cáo ${periodText(r)}`, body });
      await c.query('UPDATE work_reports SET reminded_at = $2 WHERE id = $1', [r.id, now]);
    }
    const missed = await c.query(
      `SELECT r.*, dep.name department, dep.head_id FROM work_reports r JOIN org_users u ON u.id = r.user_id AND u.status = 'active' JOIN org_departments dep ON dep.id = r.department_id
       WHERE r.submitted_at IS NULL AND r.missed_at IS NULL AND r.due_at <= $1 ORDER BY r.department_id, r.period_start LIMIT 1000 FOR UPDATE OF r SKIP LOCKED`,
      [now],
    );
    const groups = new Map<string, { first: any; count: number }>();
    for (const r of missed.rows) {
      await notify(c, r.tenant_id, { ...base, type: 'report_missed', userIds: [r.user_id], link: `/bao-cao/${r.id}`, title: `Báo cáo ${periodText(r)}`, body: 'Bạn chưa nộp báo cáo công việc' });
      await c.query('UPDATE work_reports SET missed_at = $2 WHERE id = $1', [r.id, now]);
      const key = `${r.department_id}:${r.period_start}`;
      groups.set(key, { first: r, count: (groups.get(key)?.count ?? 0) + 1 });
    }
    for (const { first: r, count } of groups.values()) {
      if (!r.head_id) continue;
      await notify(c, r.tenant_id, {
        ...base, type: 'report_missing', userIds: [r.head_id], link: `/bao-cao?tab=phong&phong=${r.department_id}&ngay=${r.period_start}`,
        title: `Báo cáo ${periodText(r)}`, body: `${r.department}: ${count} người chưa nộp báo cáo`,
      });
    }
  });
}

/** Phiếu người này đã xử lý trong kỳ, gồm cả việc làm thay. */
async function handledItems(c: Tx, r: { user_id: string; period_start: string; period_end: string }) {
  const { rows } = await c.query(
    `SELECT t.id, t.code, t.title, string_agg(DISTINCT k.name, ', ') steps FROM tasks k JOIN tickets t ON t.id = k.ticket_id
     WHERE k.status = 'done' AND coalesce(k.done_by, k.user_id) = $1 AND k.closed_at >= $2 AND k.closed_at < $3
     GROUP BY t.id ORDER BY max(k.closed_at) LIMIT 200`,
    [r.user_id, vnTime(r.period_start), vnTime(shiftDate(r.period_end, 1))],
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

@Controller('work-reports')
export class WorkReportsController {
  constructor(@Inject(Db) private db: Db) {}

  @Get('mine')
  mine(@CurrentUser() user: AuthUser) {
    return asActor(this.db, user, async (c, me) => ({
      items: (await c.query('SELECT * FROM work_reports WHERE user_id = $1 ORDER BY (submitted_at IS NULL) DESC, period_start DESC LIMIT 60', [me.id])).rows.map(view),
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
        dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ hạn nộp không hợp lệ.'), dueWeekday: z.number().int().min(1).max(7),
      }),
      body,
    );
    return asActor(this.db, user, async (c, me) => {
      const leads = await this.leads(c, me, departmentId);
      if (leads === null) throw notFound('phòng ban');
      if (!leads) throw forbidden('Chỉ Quản trị và trưởng phòng mới cài được báo cáo của phòng.');
      await c.query(
        `INSERT INTO report_settings (department_id, tenant_id, enabled, frequency, due_time, due_weekday) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (department_id) DO UPDATE SET enabled = $3, frequency = $4, due_time = $5, due_weekday = $6, enabled_at = now()`,
        [departmentId, me.tenantId, b.enabled, b.frequency, b.dueTime, b.dueWeekday],
      );
      // Đổi lịch: bỏ báo cáo chưa tới hạn mà chưa ai viết gì, để lượt quét tạo lại theo lịch mới.
      await c.query("DELETE FROM work_reports WHERE department_id = $1 AND submitted_at IS NULL AND due_at > now() AND done = '' AND blocked = '' AND plan = ''", [departmentId]);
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
           AND (u.status = 'active' OR r.submitted_at IS NOT NULL) ORDER BY (r.submitted_at IS NULL), u.name`,
        [q.departmentId, q.date],
      );
      // Nháp chưa nộp thì chỉ hiện tình trạng, không hiện nội dung.
      return { reports: rows.map((r) => (r.submitted_at ? { ...content(r), items: r.items ?? [] } : { ...view(r), done: '', blocked: '', plan: '', items: [] })) };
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
    const b = parse(bodySchema, body);
    return asActor(this.db, user, async (c, me) => {
      const r = await this.own(c, me, id);
      if (r.submitted_at && r.due_at <= new Date()) throw conflict('LOCKED', 'Đã quá hạn nên không sửa được báo cáo đã nộp.');
      const items = (await handledItems(c, r)).filter((x) => !b.excluded.includes(x.ticketId));
      if (!b.done && !items.length) throw invalid('Hãy ghi những việc bạn đã làm.');
      const { rows } = await c.query(
        'UPDATE work_reports SET done = $2, blocked = $3, plan = $4, excluded = $5, items = $6, submitted_at = now(), updated_at = now() WHERE id = $1 RETURNING *',
        [r.id, b.done, b.blocked, b.plan, b.excluded, JSON.stringify(items)],
      );
      return view(rows[0]);
    });
  }
}
