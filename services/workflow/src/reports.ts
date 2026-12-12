import { Controller, Get, Inject, Query, Res } from '@nestjs/common';
import { displayValue, isEmpty, tableSum, type Definition } from '@ew/engine';
import { conflict, CurrentUser, Db, parse, type AuthUser } from '@ew/platform';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { asActor, loadOrg } from './org';
import { getTemplate } from './templates';
import { listFilter, listQuery } from './tickets';

const statusText: Record<string, string> = {
  running: 'Đang chạy', needs_info: 'Chờ bổ sung', completed: 'Hoàn thành', rejected: 'Từ chối', cancelled: 'Đã hủy', draft: 'Nháp',
};
const MAX_ROWS = 5000;
// exceljs ghi Date theo UTC; cộng 7 giờ để ô hiện đúng giờ Việt Nam.
const vnDate = (d: Date | null) => d && new Date(d.getTime() + 7 * 3600_000);

interface StuckGroup {
  templateId: string;
  name: string;
  total: number;
  overdue: number;
  steps: unknown[];
}

@Controller()
export class ReportsController {
  constructor(@Inject(Db) private db: Db) {}

  @Get('reports/stuck')
  stuck(@CurrentUser() user: AuthUser) {
    return asActor(this.db, user, async (c, me) => {
      const { rows } = await c.query(
        `WITH open AS (
           SELECT t.id, t.code, t.title, t.template_id, tp.name template_name, t.node_id, t.node_name, t.node_since,
             ARRAY(SELECT k.user_id FROM tasks k WHERE k.ticket_id = t.id AND k.status = 'open') holders,
             EXISTS (SELECT 1 FROM tasks k WHERE k.ticket_id = t.id AND k.status = 'open' AND k.due_at < now()) overdue
           FROM tickets t JOIN templates tp ON tp.id = t.template_id
           WHERE t.status IN ('running', 'needs_info') AND ($1 OR tp.owner_id = $2))
         SELECT template_id, template_name, node_id, (array_agg(node_name ORDER BY node_since DESC))[1] node_name,
           count(*)::int count, count(*) FILTER (WHERE overdue)::int overdue,
           (array_agg(jsonb_build_object('id', id, 'code', code, 'title', title, 'since', node_since) ORDER BY node_since))[1] oldest,
           (SELECT jsonb_agg(DISTINCT h) FROM open o2, unnest(o2.holders) h WHERE o2.template_id = open.template_id AND o2.node_id = open.node_id) holders
         FROM open GROUP BY template_id, template_name, node_id ORDER BY overdue DESC, count DESC, node_name`,
        [me.role === 'admin', me.id],
      );
      const groups = new Map<string, StuckGroup>();
      for (const r of rows) {
        const g: StuckGroup = groups.get(r.template_id) ?? { templateId: r.template_id, name: r.template_name, total: 0, overdue: 0, steps: [] };
        g.total += r.count;
        g.overdue += r.overdue;
        g.steps.push({ nodeId: r.node_id, nodeName: r.node_name, count: r.count, overdue: r.overdue, oldest: r.oldest, holders: r.holders ?? [] });
        groups.set(r.template_id, g);
      }
      return [...groups.values()].sort((a, b) => b.overdue - a.overdue || b.total - a.total);
    });
  }

  @Get('tickets/export')
  async export(@CurrentUser() user: AuthUser, @Query() query: unknown, @Res() res: Response) {
    const q = parse(listQuery, query);
    const buffer = await asActor(this.db, user, async (c, me) => {
      const { where, args } = listFilter(q, me);
      const { rows } = await c.query(
        `SELECT t.code, t.title, t.status, t.node_name, t.creator_id, t.submitted_at, t.finished_at, t.state->'data' data, tp.name template_name, ver.definition
         FROM tickets t JOIN templates tp ON tp.id = t.template_id JOIN template_versions ver ON ver.id = t.version_id
         WHERE ${where} ORDER BY t.submitted_at DESC NULLS LAST LIMIT ${MAX_ROWS + 1}`,
        args,
      );
      if (rows.length > MAX_ROWS) throw conflict('TOO_MANY_ROWS', 'Có hơn 5.000 phiếu. Hãy lọc bớt theo quy trình, trạng thái hoặc từ khóa rồi xuất lại.');
      const org = await loadOrg(c);
      const name = (id: string) => org.users.find((u) => u.id === id)?.name ?? '';
      const def = q.templateId ? ((await c.query('SELECT definition FROM template_versions WHERE id = $1', [(await getTemplate(c, q.templateId)).version_id])).rows[0]?.definition as Definition | undefined) : undefined;

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Phiếu', { views: [{ state: 'frozen', ySplit: 1 }] });
      const date = { numFmt: 'dd/mm/yyyy hh:mm' };
      ws.columns = [
        { header: 'Mã phiếu', key: 'code', width: 16 },
        { header: 'Tiêu đề', key: 'title', width: 44 },
        { header: 'Quy trình', key: 'template', width: 24 },
        { header: 'Trạng thái', key: 'status', width: 14 },
        { header: 'Bước hiện tại', key: 'step', width: 22 },
        { header: 'Người tạo', key: 'creator', width: 22 },
        { header: 'Ngày gửi', key: 'submitted', width: 17, style: date },
        { header: 'Ngày kết thúc', key: 'finished', width: 17, style: date },
        ...(def?.fields ?? []).map((f) => ({
          header: f.label, key: `f_${f.id}`, width: 20,
          style: f.type === 'money' || f.type === 'table' ? { numFmt: '#,##0' } : {},
        })),
      ];
      ws.getRow(1).font = { bold: true };
      for (const t of rows) {
        const row: Record<string, unknown> = {
          code: t.code, title: t.title, template: t.template_name, status: statusText[t.status], step: t.node_name,
          creator: name(t.creator_id), submitted: vnDate(t.submitted_at), finished: vnDate(t.finished_at),
        };
        for (const f of def?.fields ?? []) {
          const v = t.data?.[f.id];
          if (isEmpty(v)) continue;
          // Chuỗi luôn ghi dạng chữ; exceljs chỉ tạo công thức từ đối tượng { formula }.
          row[`f_${f.id}`] = typeof v === 'number' ? v : f.type === 'table' && f.columns?.some((x) => x.sum) ? tableSum(f, v) : displayValue(f, v, org);
        }
        ws.addRow(row);
      }
      return wb.xlsx.writeBuffer();
    });
    res.set({
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="phieu-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    });
    res.end(Buffer.from(buffer));
  }
}
