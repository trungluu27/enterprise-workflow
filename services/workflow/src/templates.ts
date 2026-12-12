import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put } from '@nestjs/common';
import { nodeName, validateDefinition, type Definition, type Issue, type Org } from '@ew/engine';
import { AppError, conflict, CurrentUser, Db, forbidden, idOf, invalid, notFound, parse, type AuthUser, type Tx } from '@ew/platform';
import { z } from 'zod';
import { asActor, loadOrg, type Actor } from './org';

// Chỉ kiểm tra cấu trúc để lưu nháp; tính đúng đắn của sơ đồ do validateDefinition kiểm tra khi phát hành.
const id = z.string().min(1).max(80);
const label = z.string().max(200);
const pos = { id, x: z.number(), y: z.number() };
const assignee = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('users'), userIds: z.array(z.uuid()).max(50) }),
  z.object({ kind: z.literal('manager') }),
  z.object({ kind: z.literal('departmentHead'), departmentId: z.union([z.uuid(), z.literal('')]) }),
  z.object({ kind: z.literal('creator') }),
]);
const step = z.object({
  ...pos,
  name: label,
  assignee,
  mode: z.enum(['any', 'all']),
  due: z.object({ amount: z.number(), unit: z.enum(['hour', 'day']) }).nullable(),
  buttons: z.array(z.object({ id, label, kind: z.enum(['forward', 'return', 'reject']) })).max(10),
});
export const definitionSchema = z.object({
  titleTemplate: z.string().max(300),
  fields: z
    .array(
      z.object({
        id, label, required: z.boolean(), important: z.boolean(),
        type: z.enum(['text', 'longtext', 'number', 'money', 'date', 'select', 'person', 'file', 'table']),
        fillAt: z.array(id).max(100),
        options: z.array(label).max(100).optional(),
        columns: z.array(z.object({ id, label, type: z.enum(['text', 'number', 'money', 'date']), sum: z.boolean().optional() })).max(20).optional(),
      }),
    )
    .max(100)
    .refine((f) => new Set(f.map((x) => x.id)).size === f.length, 'Mã trường bị trùng.'),
  nodes: z
    .array(
      z.discriminatedUnion('type', [
        z.object({ ...pos, type: z.literal('start') }),
        step.extend({ type: z.literal('approve') }),
        step.extend({ type: z.literal('work') }),
        z.object({
          ...pos, type: z.literal('condition'), name: label,
          branches: z.array(z.object({ id, fieldId: z.string().max(80), op: z.enum(['=', '!=', '>', '>=', '<', '<=']), value: z.union([z.number(), label]) })).max(20),
        }),
        z.object({ ...pos, type: z.literal('end'), result: z.enum(['completed', 'rejected']) }),
      ]),
    )
    .max(200)
    .refine((n) => new Set(n.map((x) => x.id)).size === n.length, 'Mã khối bị trùng.'),
  edges: z.array(z.object({ id, from: id, handle: id, to: id })).max(1000),
}) satisfies z.ZodType<Definition>;

export interface TemplateRow {
  id: string;
  code: string;
  name: string;
  description: string;
  status: 'draft' | 'active' | 'paused';
  owner_id: string;
  department_ids: string[] | null;
  draft: Definition;
  revision: number;
  published_revision: number | null;
  version_id: string | null;
  updated_at: Date;
}

export async function getTemplate(c: Tx, templateId: string, lock = false): Promise<TemplateRow> {
  const t = (await c.query<TemplateRow>(`SELECT * FROM templates WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [idOf(templateId, 'quy trình')])).rows[0];
  if (!t) throw notFound('quy trình');
  return t;
}
export const canManage = (me: Actor, t: { owner_id: string }) => me.role === 'admin' || t.owner_id === me.id;
export const canStart = (me: Actor, t: TemplateRow) => !t.department_ids || canManage(me, t) || (!!me.departmentId && t.department_ids.includes(me.departmentId));

const summary = (t: TemplateRow) => ({
  id: t.id, code: t.code, name: t.name, description: t.description, status: t.status, ownerId: t.owner_id, departmentIds: t.department_ids,
  published: t.version_id !== null, hasChanges: t.revision !== t.published_revision, updatedAt: t.updated_at.toISOString(),
});

/** Lỗi và cảnh báo phụ thuộc tình trạng người dùng hiện tại. */
function checkPeople(def: Definition, org: Org): { issues: Issue[]; warnings: string[] } {
  const issues: Issue[] = [];
  const warnings: string[] = [];
  for (const n of def.nodes) {
    if (n.type !== 'approve' && n.type !== 'work') continue;
    const gone = (what: string) => issues.push({ code: 'ASSIGNEE_GONE', nodeId: n.id, message: `"${nodeName(n)}": ${what}` });
    if (n.assignee.kind === 'users') {
      for (const userId of n.assignee.userIds) {
        const u = org.users.find((x) => x.id === userId);
        if (!u) gone('có người không còn trong công ty.');
        else if (u.status === 'locked') gone(`${u.name} đã bị khóa, hãy chọn người khác.`);
        else if (u.status === 'pending') warnings.push(`${u.name} (bước "${nodeName(n)}") chưa tham gia. Việc sẽ chờ tới khi người này nhận lời mời.`);
      }
    } else if (n.assignee.kind === 'departmentHead') {
      const { departmentId } = n.assignee;
      const d = org.departments.find((x) => x.id === departmentId);
      if (departmentId && !d) gone('phòng ban không còn tồn tại.');
      else if (d && !d.headId) warnings.push(`Phòng ${d.name} chưa có trưởng phòng. Việc ở bước "${nodeName(n)}" sẽ chuyển cho người thay thế.`);
    }
  }
  return { issues, warnings: [...new Set(warnings)] };
}

const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,8}$/, 'Mã quy trình gồm 1–8 chữ cái không dấu hoặc chữ số.');
const meta = z.object({
  name: z.string().trim().min(1, 'Hãy nhập tên quy trình.').max(200),
  code,
  description: z.string().trim().max(1000),
  ownerId: z.uuid(),
  departmentIds: z.array(z.uuid()).min(1, 'Hãy chọn ít nhất một phòng ban.').max(200).nullable(),
});
const codeTaken = (e: unknown) =>
  (e as { code?: string }).code === '23505' ? conflict('CODE_TAKEN', 'Mã quy trình này đã được dùng.') : e;

@Controller()
export class TemplatesController {
  constructor(@Inject(Db) private db: Db) {}

  /** Danh bạ dùng để hiện tên và chọn người; không có email. */
  @Get('org')
  org(@CurrentUser() me: AuthUser) {
    return asActor(this.db, me, async (c) => {
      const { users, departments } = await loadOrg(c);
      return { users, departments };
    });
  }

  @Get('users/:id/ownership')
  ownership(@CurrentUser() me: AuthUser, @Param('id') userId: string) {
    return asActor(this.db, me, async (c, actor) => {
      if (actor.role !== 'admin') throw forbidden();
      return (await c.query('SELECT count(*)::int templates FROM templates WHERE owner_id = $1', [idOf(userId)])).rows[0];
    });
  }

  @Get('templates')
  list(@CurrentUser() me: AuthUser) {
    return asActor(this.db, me, async (c, actor) => {
      const { rows } = await c.query<TemplateRow>('SELECT * FROM templates WHERE $1 OR owner_id = $2 ORDER BY name', [actor.role === 'admin', actor.id]);
      return rows.map(summary);
    });
  }

  @Get('templates/startable')
  startable(@CurrentUser() me: AuthUser) {
    return asActor(this.db, me, async (c, actor) => {
      const { rows } = await c.query<TemplateRow>("SELECT * FROM templates WHERE status = 'active' ORDER BY name");
      return rows.filter((t) => canStart(actor, t)).map(summary);
    });
  }

  @Get('templates/:id')
  get(@CurrentUser() me: AuthUser, @Param('id') templateId: string) {
    return asActor(this.db, me, async (c, actor) => {
      const t = await getTemplate(c, templateId);
      if (!canManage(actor, t)) throw forbidden('Chỉ người phụ trách và Quản trị mới mở được quy trình này.');
      const v = await c.query('SELECT number, published_at, published_by FROM template_versions WHERE template_id = $1 ORDER BY number DESC', [t.id]);
      return {
        ...summary(t), draft: t.draft, revision: t.revision,
        versions: v.rows.map((r) => ({ number: r.number, publishedAt: r.published_at.toISOString(), publishedBy: r.published_by })),
      };
    });
  }

  @Post('templates')
  async create(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const b = parse(meta.pick({ name: true, code: true }).extend({ description: meta.shape.description.default(''), definition: definitionSchema }), body);
    try {
      return await asActor(this.db, me, async (c, actor) => {
        if (actor.role === 'member') throw forbidden('Bạn chưa có quyền tạo quy trình. Hãy nhờ Quản trị cấp vai trò Người tạo quy trình.');
        const { rows } = await c.query<TemplateRow>(
          'INSERT INTO templates (tenant_id, code, name, description, owner_id, draft) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
          [me.tenantId, b.code, b.name, b.description, me.userId, JSON.stringify(b.definition)],
        );
        return summary(rows[0]!);
      });
    } catch (e) {
      throw codeTaken(e);
    }
  }

  private manage<T>(me: AuthUser, templateId: string, fn: (c: Tx, t: TemplateRow, actor: Actor) => Promise<T>) {
    return asActor(this.db, me, async (c, actor) => {
      const t = await getTemplate(c, templateId, true);
      if (!canManage(actor, t)) throw forbidden('Chỉ người phụ trách và Quản trị mới sửa được quy trình này.');
      return fn(c, t, actor);
    });
  }

  @Patch('templates/:id')
  async update(@CurrentUser() me: AuthUser, @Param('id') templateId: string, @Body() body: unknown) {
    const b = parse(meta.partial(), body);
    try {
      return await this.manage(me, templateId, async (c, t) => {
        if (b.code && b.code !== t.code && t.version_id) throw conflict('CODE_FIXED', 'Không đổi được mã sau khi đã phát hành vì các phiếu cũ dùng mã này.');
        if (b.ownerId && b.ownerId !== t.owner_id) {
          const ok = await c.query("SELECT 1 FROM org_users WHERE id = $1 AND status = 'active' AND role <> 'member'", [b.ownerId]);
          if (!ok.rowCount) throw invalid('Người phụ trách phải là Quản trị hoặc Người tạo quy trình đã tham gia.');
        }
        if (b.departmentIds) {
          const ok = await c.query('SELECT count(*)::int n FROM org_departments WHERE id = ANY($1) AND NOT deleted', [b.departmentIds]);
          if (ok.rows[0].n !== new Set(b.departmentIds).size) throw invalid('Có phòng ban không hợp lệ.');
        }
        const { rows } = await c.query<TemplateRow>(
          `UPDATE templates SET name = $2, code = $3, description = $4, owner_id = $5, department_ids = $6, updated_at = now() WHERE id = $1 RETURNING *`,
          [t.id, b.name ?? t.name, b.code ?? t.code, b.description ?? t.description, b.ownerId ?? t.owner_id, b.departmentIds === undefined ? t.department_ids : b.departmentIds],
        );
        return summary(rows[0]!);
      });
    } catch (e) {
      throw codeTaken(e);
    }
  }

  @Put('templates/:id/draft')
  saveDraft(@CurrentUser() me: AuthUser, @Param('id') templateId: string, @Body() body: unknown) {
    const b = parse(z.object({ revision: z.number().int(), definition: definitionSchema }), body);
    return this.manage(me, templateId, async (c, t) => {
      checkRevision(t, b.revision);
      await c.query('UPDATE templates SET draft = $2, revision = revision + 1, updated_at = now() WHERE id = $1', [t.id, JSON.stringify(b.definition)]);
      return { revision: t.revision + 1 };
    });
  }

  @HttpCode(200)
  @Post('templates/:id/publish')
  publish(@CurrentUser() me: AuthUser, @Param('id') templateId: string, @Body() body: unknown) {
    const b = parse(z.object({ revision: z.number().int() }), body);
    return this.manage(me, templateId, async (c, t) => {
      checkRevision(t, b.revision);
      const people = checkPeople(t.draft, await loadOrg(c));
      const issues = [...validateDefinition(t.draft), ...people.issues];
      if (issues.length) throw new AppError(400, 'DIAGRAM_INVALID', `Quy trình còn ${issues.length} lỗi cần sửa trước khi phát hành.`, issues);
      const { rows } = await c.query(
        `INSERT INTO template_versions (tenant_id, template_id, number, definition, published_by)
         SELECT $1, $2, coalesce(max(number), 0) + 1, $3, $4 FROM template_versions WHERE template_id = $2 RETURNING id, number`,
        [me.tenantId, t.id, JSON.stringify(t.draft), me.userId],
      );
      const saved = await c.query<TemplateRow>(
        `UPDATE templates SET version_id = $2, published_revision = revision, updated_at = now(),
           status = CASE WHEN status = 'paused' THEN 'paused' ELSE 'active' END WHERE id = $1 RETURNING *`,
        [t.id, rows[0].id],
      );
      return { ...summary(saved.rows[0]!), version: rows[0].number, warnings: people.warnings };
    });
  }

  @HttpCode(200)
  @Post('templates/:id/pause')
  pause(@CurrentUser() me: AuthUser, @Param('id') templateId: string) {
    return this.setStatus(me, templateId, 'paused');
  }

  @HttpCode(200)
  @Post('templates/:id/resume')
  resume(@CurrentUser() me: AuthUser, @Param('id') templateId: string) {
    return this.setStatus(me, templateId, 'active');
  }

  private setStatus(me: AuthUser, templateId: string, status: 'active' | 'paused') {
    return this.manage(me, templateId, async (c, t) => {
      if (!t.version_id) throw conflict('NOT_PUBLISHED', 'Quy trình này chưa được phát hành.');
      const { rows } = await c.query<TemplateRow>('UPDATE templates SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [t.id, status]);
      return summary(rows[0]!);
    });
  }
}

function checkRevision(t: TemplateRow, revision: number) {
  if (t.revision !== revision) {
    throw conflict('STALE_DRAFT', 'Quy trình này vừa được sửa ở nơi khác. Hãy tải lại để lấy bản mới nhất.', { revision: t.revision });
  }
}
