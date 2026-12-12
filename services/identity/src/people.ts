import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Patch, Post, Put } from '@nestjs/common';
import { isDate } from '@ew/engine';
import { AppError, conflict, CurrentUser, Db, forbidden, idOf, invalid, notFound, parse, type AuthUser, type Role, type Tx } from '@ew/platform';
import { z } from 'zod';
import { createLink, email, emailTaken, isDuplicate, personName } from './links';
import { emitCompany, emitDepartment, emitUser, publicDepartment, publicUser, publish, type DepartmentRow, type UserRow } from './model';

/** Hỏi service Quy trình xem một người có đang phụ trách quy trình nào không. */
export const OWNS_TEMPLATES = Symbol('OWNS_TEMPLATES');
export type OwnsTemplates = (authorization: string, userId: string) => Promise<boolean>;

const role = z.enum(['admin', 'designer', 'member']);
const nullableId = z.uuid().nullable();
const userFields = z.object({ name: personName, role, managerId: nullableId, departmentId: nullableId });

/** Mở giao dịch cho người đang dùng được. Đọc lại tình trạng trong cơ sở dữ liệu vì mã phiên có thể cũ tới 15 phút. */
export const asMember = <T>(db: Db, me: AuthUser, fn: (c: Tx, role: Role) => Promise<T>) =>
  db.tenant(me.tenantId, async (c) => {
    const u = (await c.query('SELECT role, status FROM users WHERE id = $1', [me.userId])).rows[0];
    if (u?.status !== 'active') throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn.');
    return fn(c, u.role);
  });

/**
 * Thao tác của Quản trị. Khóa dòng công ty trước khi kiểm tra quyền để các thao tác về người chạy lần lượt:
 * hai quản trị cuối không khóa lẫn nhau được, và người vừa bị khóa không chen kịp thao tác nào.
 */
const asAdmin = <T>(db: Db, me: AuthUser, fn: (c: Tx) => Promise<T>) =>
  db.tenant(me.tenantId, async (c) => {
    await c.query('SELECT 1 FROM companies WHERE id = $1 FOR UPDATE', [me.tenantId]);
    const u = (await c.query('SELECT role, status FROM users WHERE id = $1', [me.userId])).rows[0];
    if (u?.status !== 'active') throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn.');
    if (u.role !== 'admin') throw forbidden('Chỉ Quản trị mới làm được việc này.');
    return fn(c);
  });

async function getUser(c: Tx, id: string): Promise<UserRow> {
  const u = (await c.query<UserRow>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [idOf(id, 'người dùng')])).rows[0];
  if (!u) throw notFound('người dùng');
  return u;
}
async function keepOneAdmin(c: Tx, exceptId: string) {
  const { rowCount } = await c.query("SELECT 1 FROM users WHERE role = 'admin' AND status = 'active' AND id <> $1 LIMIT 1", [exceptId]);
  if (!rowCount) throw conflict('LAST_ADMIN', 'Công ty phải còn ít nhất một Quản trị đang hoạt động.');
}
async function checkRefs(c: Tx, b: { managerId?: string | null; departmentId?: string | null }, selfId?: string) {
  if (b.managerId) {
    if (b.managerId === selfId) throw invalid('Một người không thể là quản lý của chính mình.');
    const ok = await c.query("SELECT 1 FROM users WHERE id = $1 AND status <> 'locked'", [b.managerId]);
    if (!ok.rowCount) throw invalid('Quản lý trực tiếp không hợp lệ.');
  }
  if (b.departmentId && !(await c.query('SELECT 1 FROM departments WHERE id = $1', [b.departmentId])).rowCount) throw invalid('Phòng ban không hợp lệ.');
}

@Controller('users')
export class UsersController {
  constructor(
    @Inject(Db) private db: Db,
    @Inject(OWNS_TEMPLATES) private ownsTemplates: OwnsTemplates,
  ) {}

  @Get()
  list(@CurrentUser() me: AuthUser) {
    return asMember(this.db, me, async (c) => (await c.query<UserRow>('SELECT * FROM users ORDER BY status = \'locked\', name')).rows.map(publicUser));
  }

  @Post()
  async invite(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const b = parse(userFields.partial({ managerId: true, departmentId: true }).extend({ email }), body);
    try {
      return await asAdmin(this.db, me, async (c) => {
        await checkRefs(c, b);
        const { rows } = await c.query<UserRow>(
          `INSERT INTO users (tenant_id, email, name, role, status, manager_id, department_id) VALUES ($1, $2, $3, $4, 'pending', $5, $6) RETURNING *`,
          [me.tenantId, b.email, b.name, b.role, b.managerId ?? null, b.departmentId ?? null],
        );
        await emitUser(c, rows[0]!);
        return { user: publicUser(rows[0]!), token: await createLink(c, { id: rows[0]!.id, tenantId: me.tenantId }, 'invite') };
      });
    } catch (e) {
      throw isDuplicate(e) ? emailTaken() : e;
    }
  }

  @Patch(':id')
  async update(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Headers('authorization') auth: string) {
    const b = parse(userFields.partial(), body);
    return asAdmin(this.db, me, async (c) => {
      const u = await getUser(c, id);
      await checkRefs(c, b, u.id);
      if (b.role && b.role !== 'admin' && u.role === 'admin' && u.status === 'active') await keepOneAdmin(c, u.id);
      if (b.role === 'member' && u.role !== 'member' && (await this.ownsTemplates(auth, u.id))) {
        throw conflict('OWNS_TEMPLATES', 'Người này đang phụ trách quy trình. Hãy đổi người phụ trách trước.');
      }
      const pick = <T>(v: T | undefined, old: T) => (v === undefined ? old : v);
      const { rows } = await c.query<UserRow>('UPDATE users SET name = $2, role = $3, manager_id = $4, department_id = $5, version = version + 1 WHERE id = $1 RETURNING *', [
        u.id, pick(b.name, u.name), pick(b.role, u.role), pick(b.managerId, u.manager_id), pick(b.departmentId, u.department_id),
      ]);
      await emitUser(c, rows[0]!);
      return publicUser(rows[0]!);
    });
  }

  @Post(':id/invite-link')
  inviteLink(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    return this.link(me, id, 'invite');
  }

  @Post(':id/reset-link')
  resetLink(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    return this.link(me, id, 'reset');
  }

  private link(me: AuthUser, id: string, kind: 'invite' | 'reset') {
    return asAdmin(this.db, me, async (c) => {
      const u = await getUser(c, id);
      if (u.status !== (kind === 'invite' ? 'pending' : 'active')) {
        throw conflict('WRONG_STATUS', kind === 'invite' ? 'Người này đã tham gia hoặc đã bị khóa.' : 'Chỉ đặt lại mật khẩu cho người đang hoạt động.');
      }
      return { token: await createLink(c, { id: u.id, tenantId: me.tenantId }, kind) };
    });
  }

  @HttpCode(200)
  @Post(':id/revoke-link')
  revoke(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    return asAdmin(this.db, me, async (c) => {
      const u = await getUser(c, id);
      await c.query('UPDATE links SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [u.id]);
      return { ok: true };
    });
  }

  @HttpCode(200)
  @Post(':id/lock')
  async lock(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown, @Headers('authorization') auth: string) {
    const b = parse(z.object({ replacementId: z.uuid('Hãy chọn người nhận bàn giao.'), ownerId: z.uuid().optional() }), body);
    return asAdmin(this.db, me, async (c) => {
      const u = await getUser(c, id);
      if (u.status === 'locked') throw conflict('WRONG_STATUS', 'Người này đã bị khóa.');
      if (u.role === 'admin' && u.status === 'active') await keepOneAdmin(c, u.id);
      const active = async (userId: string) =>
        (await c.query<UserRow>("SELECT * FROM users WHERE id = $1 AND id <> $2 AND status = 'active'", [userId, u.id])).rows[0];
      const next = await active(b.replacementId);
      if (!next) throw invalid('Người nhận bàn giao phải là người khác và đang hoạt động.');
      let ownerId = next.id;
      if (next.role === 'member') {
        const owner = b.ownerId ? await active(b.ownerId) : undefined;
        if (owner && owner.role !== 'member') ownerId = owner.id;
        else if (await this.ownsTemplates(auth, u.id)) {
          throw conflict('OWNER_REQUIRED', 'Người này đang phụ trách quy trình. Hãy chọn thêm người phụ trách mới là Quản trị hoặc Người tạo quy trình.');
        }
      }

      await c.query('DELETE FROM refresh_tokens WHERE user_id = $1', [u.id]);
      await c.query('UPDATE links SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [u.id]);
      // Nhân viên của người bị khóa chuyển sang người nhận; riêng người nhận lấy quản lý cấp trên của người bị khóa.
      const moved = await c.query<UserRow>(
        `UPDATE users SET version = version + 1, manager_id = CASE WHEN id = $2 THEN nullif($3::uuid, $2) ELSE $2 END WHERE manager_id = $1 RETURNING *`,
        [u.id, next.id, u.manager_id],
      );
      const depts = await c.query<DepartmentRow>('UPDATE departments SET head_id = $2, version = version + 1 WHERE head_id = $1 RETURNING *', [u.id, next.id]);
      const locked = await c.query<UserRow>("UPDATE users SET status = 'locked', version = version + 1, replaced_by = $2, owner_after = $3 WHERE id = $1 RETURNING *", [u.id, next.id, ownerId]);
      for (const row of [...moved.rows, ...locked.rows]) await emitUser(c, row);
      for (const row of depts.rows) await emitDepartment(c, row);
      await publish(c, me.tenantId, 'user.locked', { userId: u.id, replacementId: next.id, ownerId, version: locked.rows[0]!.version });
      return publicUser(locked.rows[0]!);
    });
  }

  @HttpCode(200)
  @Post(':id/unlock')
  unlock(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    return asAdmin(this.db, me, async (c) => {
      const u = await getUser(c, id);
      if (u.status !== 'locked') throw conflict('WRONG_STATUS', 'Người này không bị khóa.');
      const { rows } = await c.query<UserRow>(
        "UPDATE users SET status = CASE WHEN password_hash IS NULL THEN 'pending' ELSE 'active' END, version = version + 1, replaced_by = NULL, owner_after = NULL WHERE id = $1 RETURNING *",
        [u.id],
      );
      await emitUser(c, rows[0]!);
      await publish(c, me.tenantId, 'user.unlocked', { userId: u.id });
      return publicUser(rows[0]!);
    });
  }
}

const departmentBody = z.object({ name: z.string().trim().min(1, 'Hãy nhập tên phòng ban.').max(100), headId: nullableId.optional() });
const nameTaken = () => conflict('NAME_TAKEN', 'Đã có phòng ban tên này.');

@Controller('departments')
export class DepartmentsController {
  constructor(@Inject(Db) private db: Db) {}

  @Get()
  list(@CurrentUser() me: AuthUser) {
    return asMember(this.db, me, async (c) => (await c.query<DepartmentRow>('SELECT * FROM departments ORDER BY name')).rows.map(publicDepartment));
  }

  @Post()
  create(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const b = parse(departmentBody, body);
    return this.write(me, async (c) => {
      await checkRefs(c, { managerId: b.headId });
      return c.query<DepartmentRow>('INSERT INTO departments (tenant_id, name, head_id) VALUES ($1, $2, $3) RETURNING *', [me.tenantId, b.name, b.headId ?? null]);
    });
  }

  @Patch(':id')
  update(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(departmentBody.partial(), body);
    return this.write(me, async (c) => {
      await checkRefs(c, { managerId: b.headId });
      return c.query<DepartmentRow>(
        'UPDATE departments SET name = coalesce($2, name), head_id = CASE WHEN $3 THEN $4::uuid ELSE head_id END, version = version + 1 WHERE id = $1 RETURNING *',
        [idOf(id, 'phòng ban'), b.name ?? null, b.headId !== undefined, b.headId ?? null],
      );
    });
  }

  private async write(me: AuthUser, run: (c: Tx) => Promise<{ rows: DepartmentRow[] }>) {
    try {
      return await asAdmin(this.db, me, async (c) => {
        const d = (await run(c)).rows[0];
        if (!d) throw notFound('phòng ban');
        await emitDepartment(c, d);
        return publicDepartment(d);
      });
    } catch (e) {
      throw isDuplicate(e) ? nameTaken() : e;
    }
  }

  @Delete(':id')
  remove(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    return asAdmin(this.db, me, async (c) => {
      if ((await c.query('SELECT 1 FROM users WHERE department_id = $1 LIMIT 1', [idOf(id, 'phòng ban')])).rowCount) {
        throw conflict('NOT_EMPTY', 'Phòng ban vẫn còn người. Hãy chuyển họ sang phòng khác trước.');
      }
      if (!(await c.query('DELETE FROM departments WHERE id = $1', [id])).rowCount) throw notFound('phòng ban');
      await publish(c, me.tenantId, 'department.deleted', { id });
      return { ok: true };
    });
  }
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ không hợp lệ.');
const calendarBody = z
  .object({
    days: z.array(z.number().int().min(1).max(7)).min(1, 'Cần ít nhất một ngày làm việc.').transform((d) => [...new Set(d)].sort()),
    start: time,
    end: time,
    breakStart: time.nullable(),
    breakEnd: time.nullable(),
    holidays: z.array(z.string().refine(isDate, 'Ngày nghỉ không hợp lệ.')).max(400).transform((d) => [...new Set(d)].sort()),
  })
  .refine((v) => (v.breakStart === null) === (v.breakEnd === null), 'Giờ nghỉ trưa cần cả bắt đầu và kết thúc.')
  .refine((v) => (v.breakStart && v.breakEnd ? v.start < v.breakStart && v.breakStart < v.breakEnd && v.breakEnd < v.end : v.start < v.end), 'Giờ làm việc chưa đúng thứ tự.');

@Controller('company')
export class CompanyController {
  constructor(@Inject(Db) private db: Db) {}

  @Get()
  get(@CurrentUser() me: AuthUser) {
    return asMember(this.db, me, async (c) => (await c.query('SELECT id, name, calendar FROM companies WHERE id = $1', [me.tenantId])).rows[0]);
  }

  @Put('calendar')
  calendar(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const cal = parse(calendarBody, body);
    return asAdmin(this.db, me, async (c) => {
      await c.query('UPDATE companies SET calendar = $2, version = version + 1 WHERE id = $1', [me.tenantId, JSON.stringify(cal)]);
      await emitCompany(c, me.tenantId);
      return { calendar: cal };
    });
  }
}
