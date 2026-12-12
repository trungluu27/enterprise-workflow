import { substituteOf } from './engine';
import type { Context, Definition, OrgUser, StepNode } from './types';

/** Quản lý trực tiếp: theo khai báo; trống thì trưởng phòng, trừ khi chính họ là trưởng phòng. */
export function managerOf(ctx: Context, userId: string): string | null {
  const u = ctx.org.users.find((x) => x.id === userId);
  if (!u) return null;
  if (u.managerId) return u.managerId;
  const head = ctx.org.departments.find((d) => d.id === u.departmentId)?.headId ?? null;
  return head === userId ? null : head;
}

function wanted(ctx: Context, n: StepNode): string[] {
  const a = n.assignee;
  switch (a.kind) {
    case 'users':
      return a.userIds;
    case 'manager':
      return [managerOf(ctx, ctx.creatorId)].filter((x) => x !== null);
    case 'departmentHead':
      return [ctx.org.departments.find((d) => d.id === a.departmentId)?.headId ?? null].filter((x) => x !== null);
    case 'creator':
      return [ctx.creatorId];
  }
}

/**
 * Người nhận việc của một bước. replaced cho biết đã phải dùng người thay thế vì sao.
 * exclude: người không được nhận, ví dụ người đã ký thay trong chính bước này.
 */
export function pickAssignees(_def: Definition, n: StepNode, ctx: Context, exclude: string[] = []): { userIds: string[]; replaced: string | null } {
  const usable = (id: string | null): OrgUser | undefined => {
    if (!id) return undefined;
    const u = ctx.org.users.find((x) => x.id === substituteOf(ctx, id));
    if (!u || u.status === 'locked' || exclude.includes(u.id)) return undefined;
    return n.type === 'approve' && u.id === ctx.creatorId ? undefined : u;
  };
  const asked = wanted(ctx, n);
  const direct = [...new Set(asked.flatMap((id) => usable(id)?.id ?? []))];
  if (direct.length) return { userIds: direct, replaced: direct.some((id) => !asked.includes(id)) ? 'locked' : null };

  const reason = asked.includes(ctx.creatorId) ? 'creator_is_approver' : 'vacant';
  const admins = ctx.org.users
    .filter((u) => u.role === 'admin' && u.status === 'active')
    .sort((a, b) => (a.joinedAt ?? '').localeCompare(b.joinedAt ?? ''))
    .map((u) => u.id);
  for (const id of [managerOf(ctx, ctx.creatorId), ctx.ownerId, ...admins]) {
    const u = usable(id);
    if (u) return { userIds: [u.id], replaced: reason };
  }
  return { userIds: [], replaced: reason };
}
