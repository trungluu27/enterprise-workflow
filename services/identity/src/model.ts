import type { CompanyPayload, DepartmentPayload, IdentityEvents, Role, UserPayload, UserStatus } from '@ew/contracts';
import { emit, type Tx } from '@ew/platform';

export interface UserRow {
  id: string;
  tenant_id: string;
  email: string;
  name: string;
  password_hash: string | null;
  role: Role;
  status: UserStatus;
  manager_id: string | null;
  department_id: string | null;
  joined_at: Date | null;
  version: number;
  replaced_by: string | null;
  owner_after: string | null;
}
export interface DepartmentRow {
  id: string;
  tenant_id: string;
  name: string;
  head_id: string | null;
  version: number;
}

export const publicUser = (u: UserRow) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  status: u.status,
  managerId: u.manager_id,
  departmentId: u.department_id,
  joinedAt: u.joined_at?.toISOString() ?? null,
});
export const publicDepartment = (d: DepartmentRow) => ({ id: d.id, name: d.name, headId: d.head_id });

export const publish = <K extends keyof IdentityEvents>(c: Tx, tenantId: string, type: K, payload: IdentityEvents[K]) => emit(c, { type, tenantId, payload });

export const userPayload = (u: UserRow): UserPayload => ({ ...publicUser(u), version: u.version });
export const departmentPayload = (d: DepartmentRow): DepartmentPayload => ({ ...publicDepartment(d), version: d.version });
export async function companyPayload(c: Tx, id: string): Promise<CompanyPayload> {
  return (await c.query<CompanyPayload>('SELECT id, name, calendar, version FROM companies WHERE id = $1', [id])).rows[0]!;
}

export const emitUser = (c: Tx, u: UserRow) => publish(c, u.tenant_id, 'user.upserted', userPayload(u));
export const emitDepartment = (c: Tx, d: DepartmentRow) => publish(c, d.tenant_id, 'department.upserted', departmentPayload(d));
export const emitCompany = async (c: Tx, id: string) => publish(c, id, 'company.upserted', await companyPayload(c, id));
