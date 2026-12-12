export type FieldType = 'text' | 'longtext' | 'number' | 'money' | 'date' | 'select' | 'person' | 'file' | 'table';
export type ColumnType = 'text' | 'number' | 'money' | 'date';

export interface Column {
  id: string;
  label: string;
  type: ColumnType;
  /** Cột tiền được cộng; mỗi bảng tối đa một cột. */
  sum?: boolean;
}

export interface Field {
  id: string;
  label: string;
  type: FieldType;
  required: boolean;
  /** Đổi giá trị thì các bước đã duyệt phía sau phải làm lại. */
  important: boolean;
  /** Mã khối Bắt đầu hoặc mã bước được điền trường này. */
  fillAt: string[];
  options?: string[];
  columns?: Column[];
}

export type Assignee =
  | { kind: 'users'; userIds: string[] }
  | { kind: 'manager' }
  | { kind: 'departmentHead'; departmentId: string }
  | { kind: 'creator' };

export type ButtonKind = 'forward' | 'return' | 'reject';
export interface StepButton {
  id: string;
  label: string;
  kind: ButtonKind;
}
export interface Duration {
  amount: number;
  unit: 'hour' | 'day';
}

interface Positioned {
  id: string;
  x: number;
  y: number;
}
export interface StartNode extends Positioned {
  type: 'start';
}
export interface StepNode extends Positioned {
  type: 'approve' | 'work';
  name: string;
  assignee: Assignee;
  mode: 'any' | 'all';
  due: Duration | null;
  buttons: StepButton[];
}
export type Operator = '=' | '!=' | '>' | '>=' | '<' | '<=';
export interface Branch {
  id: string;
  fieldId: string;
  op: Operator;
  value: number | string;
}
export interface ConditionNode extends Positioned {
  type: 'condition';
  name: string;
  branches: Branch[];
}
export interface EndNode extends Positioned {
  type: 'end';
  result: 'completed' | 'rejected';
}
export type FlowNode = StartNode | StepNode | ConditionNode | EndNode;

/** handle: 'next' (Bắt đầu), mã nút (bước), mã nhánh hoặc 'else' (điều kiện). */
export interface Edge {
  id: string;
  from: string;
  handle: string;
  to: string;
}

export interface Definition {
  /** Ví dụ: "Thanh toán – {Nhà cung cấp} – {Số tiền}". */
  titleTemplate: string;
  fields: Field[];
  nodes: FlowNode[];
  edges: Edge[];
}

export interface OrgUser {
  id: string;
  name: string;
  status: 'pending' | 'active' | 'locked';
  role: 'admin' | 'designer' | 'member';
  managerId: string | null;
  departmentId: string | null;
  joinedAt: string | null;
}
export interface Org {
  users: OrgUser[];
  departments: { id: string; name: string; headId: string | null }[];
  /** Người bị khóa → người nhận thay. */
  substitutes: Record<string, string>;
}

export type Data = Record<string, unknown>;

export interface Context {
  org: Org;
  creatorId: string;
  ownerId: string;
}

export interface Slot {
  userId: string;
  status: 'open' | 'done' | 'closed';
  snapshot?: Data;
  /** Người làm thay theo ủy quyền. */
  by?: string;
}
export interface Completion {
  buttonId: string;
  snapshot: Data;
  userIds: string[];
}
export interface TicketState {
  status: 'running' | 'needs_info' | 'completed' | 'rejected' | 'cancelled';
  nodeId: string | null;
  slots: Slot[];
  data: Data;
  completions: Record<string, Completion>;
  /** Kết quả từng người của bước Tất cả vừa trả lại. */
  partials: Record<string, Slot[]>;
  openCounts: Record<string, number>;
  rework: { target: string; returner: string } | null;
  /** Đã từng có bước hoàn thành; không mất đi khi bị trả lại. */
  progressed?: boolean;
}

export type Action =
  /** by: người thực sự bấm khi làm thay cho userId. */
  | { type: 'button'; userId: string; by?: string; buttonId: string; data?: Data; reason?: string }
  | { type: 'resubmit'; userId: string; data?: Data }
  | { type: 'withdraw'; userId: string }
  | { type: 'cancel'; userId: string; reason: string }
  | { type: 'reassign'; userId: string; from: string; to: string };

export type HistoryType =
  | 'submitted' | 'resubmitted' | 'acted' | 'returned' | 'rejected' | 'completed' | 'withdrawn' | 'cancelled' | 'reassigned'
  | 'step_opened' | 'step_kept' | 'step_redo' | 'branch' | 'replaced';
export interface HistoryEntry {
  type: HistoryType;
  userId?: string;
  nodeId?: string;
  nodeName?: string;
  button?: string;
  reason?: string;
  details?: Record<string, unknown>;
}
export interface Opened {
  nodeId: string;
  name: string;
  kind: 'approve' | 'work' | 'supplement';
  userIds: string[];
  due: Duration | null;
  /** Lần mở thứ mấy trong phiếu này. */
  count: number;
}
export interface Result {
  state: TicketState;
  history: HistoryEntry[];
  opened: Opened | null;
}

export type EngineErrorCode = 'NO_ASSIGNEE' | 'NOT_ASSIGNED' | 'NOT_ALLOWED' | 'REASON_REQUIRED' | 'DATA_INVALID' | 'BROKEN_FLOW';
export class EngineError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}
