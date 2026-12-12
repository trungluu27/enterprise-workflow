import {
  act, buildTemplate, start,
  type Action, type Context, type Data, type Definition, type Org, type OrgUser, type Result, type StepNode, type TicketState,
} from '../src/index';

const user = (id: string, p: Partial<OrgUser> = {}): OrgUser => ({
  id, name: id, status: 'active', role: 'member', managerId: null, departmentId: 'sales', joinedAt: '2026-01-02T00:00:00Z', ...p,
});
export const org = (): Org => ({
  users: [
    user('nhanvien', { managerId: 'quanly' }),
    user('quanly', { managerId: 'giamdoc' }),
    user('giamdoc', { role: 'admin', joinedAt: '2026-01-01T00:00:00Z', departmentId: null }),
    user('ketoan', { role: 'designer', departmentId: 'fin' }),
    user('ketoan2', { departmentId: 'fin' }),
    user('admin2', { role: 'admin', joinedAt: '2026-03-01T00:00:00Z', departmentId: null }),
  ],
  departments: [
    { id: 'sales', name: 'Kinh doanh', headId: 'quanly' },
    { id: 'fin', name: 'Kế toán', headId: 'ketoan' },
  ],
  substitutes: {},
});
export const ctx = (p: Partial<Context> = {}): Context => ({ org: org(), creatorId: 'nhanvien', ownerId: 'ketoan', ...p });

export const payment = () => buildTemplate('payment', { director: 'giamdoc', accountant: 'ketoan' });
export const paymentData = (amount: number): Data => ({
  noi_dung: 'Tiền điện', nha_cung_cap: 'Điện lực', so_tien: amount, hinh_thuc: 'Chuyển khoản', chung_tu: ['f1'],
});
export const step = (d: Definition, name: string) => d.nodes.find((n) => 'name' in n && n.name === name) as StepNode;

/** Lái một phiếu bằng tên nút để kịch bản đọc như lời kể. */
export class Run {
  last: Result;
  constructor(readonly def: Definition, data: Data, readonly c: Context = ctx()) {
    this.last = start(def, data, c);
  }
  get state(): TicketState {
    return this.last.state;
  }
  get at() {
    const n = this.def.nodes.find((x) => x.id === this.state.nodeId);
    return n && 'name' in n ? n.name : (n?.type ?? null);
  }
  get waiting() {
    return this.state.slots.filter((s) => s.status === 'open').map((s) => s.userId);
  }
  get types() {
    return this.last.history.map((h) => h.type);
  }
  do(action: Action) {
    this.last = act(this.def, this.state, action, this.c);
    return this;
  }
  press(userId: string, label: string, p: { data?: Data; reason?: string } = {}) {
    const n = this.def.nodes.find((x) => x.id === this.state.nodeId);
    const b = n && 'buttons' in n ? n.buttons.find((x) => x.label === label) : undefined;
    if (!b) throw new Error(`Không có nút ${label} ở ${this.at}`);
    return this.do({ type: 'button', userId, buttonId: b.id, ...p });
  }
  resubmit(data: Data = {}) {
    return this.do({ type: 'resubmit', userId: this.c.creatorId, data });
  }
}
