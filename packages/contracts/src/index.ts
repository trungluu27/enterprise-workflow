import type { Calendar } from '@ew/engine';

export type Role = 'admin' | 'designer' | 'member';
export type UserStatus = 'pending' | 'active' | 'locked';
export const roleLabels: Record<Role, string> = { admin: 'Quản trị', designer: 'Người tạo quy trình', member: 'Thành viên' };

/** Tên hàng đợi của từng service nhận sự kiện. */
export const queues = { workflow: 'ew-workflow', worker: 'ew-worker' } as const;

// Sự kiện từ service Tài khoản. version tăng dần theo từng bản ghi; bản cũ hơn bị bỏ qua.
export interface UserPayload {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: UserStatus;
  managerId: string | null;
  departmentId: string | null;
  joinedAt: string | null;
  version: number;
}
export interface DepartmentPayload {
  id: string;
  name: string;
  headId: string | null;
  version: number;
}
export interface CompanyPayload {
  id: string;
  name: string;
  calendar: Calendar;
  version: number;
}
export interface UserLockedPayload {
  userId: string;
  replacementId: string;
  /** Người phụ trách mới cho các quy trình của người bị khóa. */
  ownerId: string;
  /** version của người bị khóa lúc khóa; người này đã có bản mới hơn thì sự kiện không còn giá trị. */
  version: number;
}
export interface IdentityEvents {
  'company.upserted': CompanyPayload;
  'user.upserted': UserPayload;
  'department.upserted': DepartmentPayload;
  'department.deleted': { id: string };
  /** Danh sách đầy đủ khi đồng bộ lại; phòng không có trong danh sách là đã xóa. */
  'departments.all': { ids: string[] };
  'user.locked': UserLockedPayload;
  'user.unlocked': { userId: string };
}

// Sự kiện từ service Quy trình sang Tác vụ nền.
export type NotificationType =
  | 'task_assigned' | 'returned' | 'reassigned' | 'due_soon' | 'overdue' | 'escalated' | 'reopened_often'
  | 'completed' | 'rejected' | 'cancelled' | 'mentioned' | 'commented'
  | 'delegated' | 'delegation_ended' | 'report_due' | 'report_missed' | 'report_missing';
export interface NotifyPayload {
  type: NotificationType;
  userIds: string[];
  /** null khi thông báo không gắn với phiếu; khi đó dùng link. */
  ticketId: string | null;
  ticketCode: string | null;
  link?: string;
  title: string;
  body: string;
}
