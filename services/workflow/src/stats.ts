import { Controller, Get, Inject, Query } from '@nestjs/common';
import { isDate, shiftDate, vnDate, vnTime, workingClock, workingMinutes } from '@ew/engine';
import { CurrentUser, Db, invalid, parse, type AuthUser } from '@ew/platform';
import { z } from 'zod';
import { asActor, loadCalendar } from './org';

const day = z.string().refine(isDate, 'Ngày không hợp lệ.');
const querySchema = z.object({ from: day, to: day, templateId: z.uuid().optional() });

/** Cộng dồn số việc và thời gian để lấy trung bình. */
class Tally {
  done = 0;
  withDue = 0;
  onTime = 0;
  minutes = 0;
  open = 0;
  overdue = 0;
  returned = 0;
  get view() {
    const { done, withDue, onTime, open, overdue, returned } = this;
    return { done, withDue, onTime, open, overdue, returned, avgMinutes: done ? Math.round(this.minutes / done) : null };
  }
}

@Controller()
export class StatsController {
  constructor(@Inject(Db) private db: Db) {}

  /** Chỉ trả về con số, không trả về nội dung phiếu, vì trưởng phòng có thể không được xem phiếu của quy trình khác. */
  @Get('reports/summary')
  summary(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const q = parse(querySchema, query);
    if (q.to < q.from) throw invalid('Ngày kết thúc phải từ ngày bắt đầu trở đi.');
    if (q.to > shiftDate(q.from, 366)) throw invalid('Chỉ xem được tối đa một năm mỗi lần.');
    return asActor(this.db, user, async (c, me) => {
      const cal = await loadCalendar(c);
      const staff = (
        await c.query('SELECT u.id FROM org_users u LEFT JOIN org_departments dep ON dep.id = u.department_id AND NOT dep.deleted WHERE u.manager_id = $1 OR (dep.head_id = $1 AND u.id <> $1)', [me.id])
      ).rows.map((r) => r.id as string);
      // $1 Quản trị, $2 người xem, $3 nhân viên của người xem, $4 quy trình
      const scope = (person: string) => `($1 OR tp.owner_id = $2 OR ${person} = ANY($3)) AND ($4::uuid IS NULL OR tp.id = $4)`;
      const args = [me.role === 'admin', me.id, staff, q.templateId ?? null];
      const range = [vnTime(q.from), vnTime(shiftDate(q.to, 1))];

      const people = new Map<string, Tally>();
      const steps = new Map<string, Tally & { templateName?: string; name?: string }>();
      const tally = <K>(m: Map<K, Tally>, k: K) => m.get(k) ?? (m.set(k, new Tally()), m.get(k)!);
      const step = (r: any) => Object.assign(tally(steps, `${r.template_id}:${r.node_id}`), { templateName: r.template_name, name: r.name });

      const closed = await c.query(
        `SELECT coalesce(k.done_by, k.user_id) person, k.node_id, k.name, k.kind, k.opened_at, k.closed_at, k.due_at, tp.id template_id, tp.name template_name
         FROM tasks k JOIN tickets t ON t.id = k.ticket_id JOIN templates tp ON tp.id = t.template_id
         WHERE k.status = 'done' AND k.closed_at >= $5 AND k.closed_at < $6 AND ${scope('coalesce(k.done_by, k.user_id)')}`,
        [...args, ...range],
      );
      const since = (rows: any[], key: string) => rows.reduce((min: Date, r) => (r[key] < min ? r[key] : min), range[0]!);
      const clock = workingClock(cal, since(closed.rows, 'opened_at'), range[1]!);
      for (const r of closed.rows) {
        const minutes = clock(r.opened_at, r.closed_at);
        for (const x of [tally(people, r.person as string), ...(r.kind === 'supplement' ? [] : [step(r)])]) {
          x.done++;
          x.minutes += minutes;
          if (r.due_at) x.withDue++;
          if (r.due_at && r.closed_at <= r.due_at) x.onTime++;
        }
      }
      const open = await c.query(
        `SELECT k.user_id person, k.node_id, k.name, k.kind, coalesce(k.due_at < now(), false) overdue, tp.id template_id, tp.name template_name
         FROM tasks k JOIN tickets t ON t.id = k.ticket_id JOIN templates tp ON tp.id = t.template_id WHERE k.status = 'open' AND ${scope('k.user_id')}`,
        args,
      );
      for (const r of open.rows) {
        for (const x of [tally(people, r.person as string), ...(r.kind === 'supplement' ? [] : [step(r)])]) {
          x.open++;
          if (r.overdue) x.overdue++;
        }
      }
      const returned = await c.query(
        `SELECT h.node_id, h.node_name "name", tp.id template_id, tp.name template_name, count(*)::int n FROM history h JOIN tickets t ON t.id = h.ticket_id JOIN templates tp ON tp.id = t.template_id
         WHERE h.type = 'returned' AND h.at >= $5 AND h.at < $6 AND ${scope('h.user_id')} GROUP BY 1, 2, 3, 4`,
        [...args, ...range],
      );
      for (const r of returned.rows) step(r).returned += r.n;

      const tickets = (
        await c.query(
          `SELECT t.status, t.submitted_at, t.finished_at FROM tickets t JOIN templates tp ON tp.id = t.template_id
           WHERE t.submitted_at IS NOT NULL AND ((t.submitted_at >= $5 AND t.submitted_at < $6) OR (t.finished_at >= $5 AND t.finished_at < $6)) AND ${scope('t.creator_id')}`,
          [...args, ...range],
        )
      ).rows;
      const inRange = (d: Date | null) => !!d && d >= range[0]! && d < range[1]!;

      // Trên hai tháng thì gộp theo tuần để cột không quá dày.
      const weekly = q.to > shiftDate(q.from, 62);
      const bucket = (date: string) => (weekly ? shiftDate(date, 1 - (new Date(`${date}T00:00:00Z`).getUTCDay() || 7)) : date);
      const trend = new Map<string, { submitted: number; completed: number }>();
      for (let d = q.from; d <= q.to; d = shiftDate(d, 1)) if (!trend.has(bucket(d))) trend.set(bucket(d), { submitted: 0, completed: 0 });
      const count = { submitted: 0, completed: 0, rejected: 0, cancelled: 0 };
      let minutes = 0;
      const ticketClock = workingClock(cal, since(tickets, 'submitted_at'), range[1]!);
      for (const t of tickets) {
        if (inRange(t.submitted_at)) {
          count.submitted++;
          trend.get(bucket(vnDate(t.submitted_at)))!.submitted++;
        }
        if (!inRange(t.finished_at)) continue;
        count[t.status as 'completed' | 'rejected' | 'cancelled']++;
        if (t.status !== 'completed') continue;
        trend.get(bucket(vnDate(t.finished_at)))!.completed++;
        minutes += ticketClock(t.submitted_at, t.finished_at);
      }

      const templates = await c.query(
        `SELECT tp.id, tp.name FROM templates tp WHERE $1 OR tp.owner_id = $2
           OR EXISTS (SELECT 1 FROM tickets t JOIN tasks k ON k.ticket_id = t.id WHERE t.template_id = tp.id AND (k.user_id = ANY($3) OR k.done_by = ANY($3))) ORDER BY tp.name`,
        args.slice(0, 3),
      );
      const sorted = <T extends { done: number; open: number }>(rows: T[]) => rows.sort((a, b) => b.done - a.done || b.open - a.open);
      return {
        tickets: { ...count, avgMinutes: count.completed ? Math.round(minutes / count.completed) : null },
        weekly,
        templates: templates.rows,
        trend: [...trend].map(([date, v]) => ({ date, ...v })),
        people: sorted([...people].map(([userId, t]) => ({ userId, ...t.view }))),
        steps: [...steps].map(([key, t]) => ({ key, templateName: t.templateName!, name: t.name!, ...t.view })).sort((a, b) => (b.avgMinutes ?? -1) - (a.avgMinutes ?? -1)),
        /** Để giao diện đổi phút thành ngày làm việc. */
        dayMinutes: workingMinutes({ ...cal, days: [1, 2, 3, 4, 5, 6, 7], holidays: [] }, vnTime(q.from), vnTime(shiftDate(q.from, 1))),
      };
    });
  }
}
