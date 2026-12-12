import type { CompanyPayload, DepartmentPayload, NotifyPayload, UserPayload } from '@ew/contracts';
import { defaultCalendar, EngineError, type Calendar, type Org, type Slot } from '@ew/engine';
import { AppError, emit, type AuthUser, type Db, type DomainEvent, type Role, type Tx } from '@ew/platform';

/** Áp dụng một sự kiện từ service Tài khoản. Bản ghi có version cũ hơn bản đang giữ bị bỏ qua. */
export async function applyIdentityEvent(c: Tx, e: DomainEvent): Promise<void> {
  const t = e.tenantId;
  switch (e.type) {
    case 'company.upserted': {
      const p = e.payload as CompanyPayload;
      await c.query(
        `INSERT INTO org_companies (tenant_id, name, calendar, version) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id) DO UPDATE SET name = EXCLUDED.name, calendar = EXCLUDED.calendar, version = EXCLUDED.version
         WHERE org_companies.version < EXCLUDED.version`,
        [t, p.name, JSON.stringify(p.calendar), p.version],
      );
      return;
    }
    case 'user.upserted': {
      const p = e.payload as UserPayload;
      await c.query(
        `INSERT INTO org_users (id, tenant_id, name, email, role, status, manager_id, department_id, joined_at, version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, role = EXCLUDED.role, status = EXCLUDED.status,
           manager_id = EXCLUDED.manager_id, department_id = EXCLUDED.department_id, joined_at = EXCLUDED.joined_at, version = EXCLUDED.version
         WHERE org_users.version < EXCLUDED.version`,
        [p.id, t, p.name, p.email, p.role, p.status, p.managerId, p.departmentId, p.joinedAt, p.version],
      );
      return;
    }
    case 'department.upserted': {
      const p = e.payload as DepartmentPayload;
      await c.query(
        `INSERT INTO org_departments (id, tenant_id, name, head_id, version) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, head_id = EXCLUDED.head_id, version = EXCLUDED.version
         WHERE org_departments.version < EXCLUDED.version`,
        [p.id, t, p.name, p.headId, p.version],
      );
      return;
    }
    case 'departments.all':
      await c.query('UPDATE org_departments SET deleted = true, head_id = NULL WHERE tenant_id = $1 AND NOT (id = ANY($2))', [t, (e.payload as { ids: string[] }).ids]);
      return;
    case 'department.deleted':
      await c.query('UPDATE org_departments SET deleted = true, head_id = NULL WHERE id = $1', [(e.payload as { id: string }).id]);
  }
}

export async function loadOrg(c: Tx): Promise<Org> {
  const users = await c.query('SELECT * FROM org_users ORDER BY name');
  const departments = await c.query('SELECT * FROM org_departments WHERE NOT deleted ORDER BY name');
  const subs = await c.query('SELECT user_id, replacement_id FROM substitutes');
  return {
    users: users.rows.map((u) => ({
      id: u.id, name: u.name, status: u.status, role: u.role, managerId: u.manager_id, departmentId: u.department_id,
      joinedAt: u.joined_at?.toISOString() ?? null,
    })),
    departments: departments.rows.map((d) => ({ id: d.id, name: d.name, headId: d.head_id })),
    substitutes: Object.fromEntries(subs.rows.map((s) => [s.user_id, s.replacement_id])),
  };
}

/**
 * Khóa tư vấn theo công ty. Thao tác giao việc giữ khóa chung; khóa người dùng giữ khóa riêng,
 * nên không có việc nào được giao cho người bị khóa ngay sau lượt quét bàn giao.
 */
export const orgLock = (c: Tx, tenantId: string, mode: 'shared' | 'exclusive') =>
  c.query(`SELECT pg_advisory_xact_lock${mode === 'shared' ? '_shared' : ''}(hashtext('org'), hashtext($1))`, [tenantId]);

export async function loadCalendar(c: Tx): Promise<Calendar> {
  return (await c.query('SELECT calendar FROM org_companies LIMIT 1')).rows[0]?.calendar ?? defaultCalendar;
}

export interface Actor {
  id: string;
  name: string;
  tenantId: string;
  role: Role;
  departmentId: string | null;
}

/** Mở giao dịch của công ty và kiểm tra lại người dùng theo bản sao mới nhất, không tin vai trò cũ trong mã phiên. */
export function asActor<T>(db: Db, me: AuthUser, fn: (c: Tx, me: Actor) => Promise<T>): Promise<T> {
  return db.tenant(me.tenantId, async (c) => {
    const u = (await c.query('SELECT name, role, status, department_id FROM org_users WHERE id = $1', [me.userId])).rows[0];
    if (!u) throw new AppError(503, 'SYNCING', 'Tài khoản đang được chuẩn bị. Hãy thử lại sau vài giây.');
    if (u.status !== 'active') throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn.');
    try {
      return await fn(c, { id: me.userId, tenantId: me.tenantId, name: u.name, role: u.role, departmentId: u.department_id });
    } catch (e) {
      throw e instanceof EngineError ? toAppError(e) : e;
    }
  });
}

const statusOf: Record<EngineError['code'], number> = {
  DATA_INVALID: 400, REASON_REQUIRED: 400, NOT_ALLOWED: 403, NOT_ASSIGNED: 409, NO_ASSIGNEE: 409, BROKEN_FLOW: 409,
};
export const toAppError = (e: EngineError) => new AppError(statusOf[e.code], e.code, e.message, e.fields);

/** Khoảng ủy quyền đang có hiệu lực hôm nay (giờ Việt Nam). Cần bảng d là delegations. */
export const DELEGATION_ACTIVE = "(d.cancelled_at IS NULL AND (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN d.starts_on AND d.ends_on)";

/**
 * Báo một việc cho người được giao, và báo riêng cho người đang được họ ủy quyền.
 * Người ủy quyền không được làm thay (là người tạo phiếu, hoặc đã có phần trong bước) thì không nhận tin.
 */
export async function notifyTask(
  c: Tx,
  tenantId: string,
  p: NotifyPayload,
  task: { kind: string; creatorId: string; slots: Slot[] },
  exceptUserId?: string,
) {
  await notify(c, tenantId, p, exceptUserId);
  if (task.kind === 'supplement') return;
  const { rows } = await c.query(
    `SELECT d.delegate_id, u.name FROM delegations d JOIN org_users u ON u.id = d.user_id WHERE d.user_id = ANY($1) AND ${DELEGATION_ACTIVE}`,
    [p.userIds],
  );
  for (const r of rows) {
    const blocked = (task.kind === 'approve' && r.delegate_id === task.creatorId) || task.slots.some((x) => x.userId === r.delegate_id || (x.by === r.delegate_id && x.status === 'done'));
    if (!blocked) await notify(c, tenantId, { ...p, userIds: [r.delegate_id], body: `${p.body} (thay ${r.name})` }, exceptUserId);
  }
}

/** Gửi thông báo, bỏ người gây ra sự việc và người trùng. */
export async function notify(c: Tx, tenantId: string, p: NotifyPayload, exceptUserId?: string) {
  const userIds = [...new Set(p.userIds)].filter((id) => id !== exceptUserId);
  if (userIds.length) await emit(c, { type: 'notify', tenantId, payload: { ...p, userIds } satisfies NotifyPayload });
}
