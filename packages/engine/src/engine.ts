import { pickAssignees } from './assignees';
import {
  EngineError,
  type Action, type Branch, type ConditionNode, type Context, type Data, type Definition, type FlowNode, type HistoryEntry,
  type Opened, type Result, type Slot, type StepNode, type TicketState,
} from './types';
import { checkData, comparable, isEmpty, same } from './values';

const SUPPLEMENT_DUE = { amount: 1, unit: 'day' } as const;

const isStep = (n: FlowNode | undefined): n is StepNode => n?.type === 'approve' || n?.type === 'work';

function matches(def: Definition, b: Branch, data: Data): boolean {
  const field = def.fields.find((f) => f.id === b.fieldId);
  if (!field || isEmpty(data[b.fieldId])) return false;
  const v = comparable(field, data[b.fieldId]) as number | string;
  switch (b.op) {
    case '=':
      return v === b.value;
    case '!=':
      return v !== b.value;
    case '>':
      return v > b.value;
    case '>=':
      return v >= b.value;
    case '<':
      return v < b.value;
    case '<=':
      return v <= b.value;
  }
}

/** Một lượt xử lý: giữ bản sao trạng thái, ghi lịch sử, rồi trả kết quả. Không đụng tới dữ liệu đầu vào. */
class Turn {
  readonly state: TicketState;
  readonly history: HistoryEntry[] = [];
  opened: Opened | null = null;

  constructor(
    private def: Definition,
    state: TicketState,
    private ctx: Context,
  ) {
    this.state = structuredClone(state);
  }

  get result(): Result {
    return { state: this.state, history: this.history, opened: this.opened };
  }

  node(id: string | null): FlowNode {
    const n = this.def.nodes.find((x) => x.id === id);
    if (!n) throw new EngineError('BROKEN_FLOW', 'Sơ đồ quy trình bị hỏng. Hãy báo người phụ trách.');
    return n;
  }

  target(from: string, handle: string): string {
    const e = this.def.edges.find((x) => x.from === from && x.handle === handle);
    if (!e) throw new EngineError('BROKEN_FLOW', 'Đường đi này chưa được nối. Hãy báo người phụ trách.');
    return e.to;
  }

  /**
   * Các trường quan trọng như người xử lý nhìn thấy lúc này. Trường để trống dù đã qua nơi điền được ghi là null,
   * để việc điền thêm về sau (ví dụ số tài khoản) cũng tính là thay đổi. Trường của bước chưa tới thì bỏ qua.
   */
  snapshot(nodeId: string): Data {
    const passed = (id: string) => id === nodeId || !!this.state.completions[id] || this.def.nodes.some((n) => n.id === id && n.type === 'start');
    const out: Data = {};
    for (const f of this.def.fields) {
      if (!f.important) continue;
      if (!isEmpty(this.state.data[f.id])) out[f.id] = this.state.data[f.id];
      else if (f.fillAt.some(passed)) out[f.id] = null;
    }
    return out;
  }

  changedSince(snapshot: Data): string[] {
    return Object.keys(snapshot)
      .filter((id) => !same(snapshot[id], this.state.data[id]))
      .map((id) => this.def.fields.find((f) => f.id === id)?.label ?? id);
  }

  /**
   * Đi từ một khối tới bước kế tiếp cần người xử lý.
   * keepUntil: mã bước đã trả lại. Khi có, các bước đã xong mà giá trị quan trọng không đổi được giữ kết quả.
   */
  advance(nodeId: string, keepUntil: string | null) {
    const passed = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const n = this.node(nodeId);
      if (n.type === 'end') return this.finish(n.result);
      if (n.type === 'start') throw new EngineError('BROKEN_FLOW', 'Đường đi tiếp không được quay về Bắt đầu.');
      if (n.type === 'condition') {
        nodeId = this.target(n.id, this.branch(n));
        continue;
      }
      const done = this.state.completions[n.id];
      if (keepUntil && done && n.id !== keepUntil && !passed.has(n.id)) {
        const fields = this.changedSince(done.snapshot);
        if (!fields.length) {
          passed.add(n.id);
          this.history.push({ type: 'step_kept', nodeId: n.id, nodeName: n.name });
          nodeId = this.target(n.id, done.buttonId);
          continue;
        }
        this.history.push({ type: 'step_redo', nodeId: n.id, nodeName: n.name, details: { fields } });
      }
      return this.open(n, keepUntil === n.id);
    }
    throw new EngineError('BROKEN_FLOW', 'Sơ đồ có vòng lặp không dừng. Hãy báo người phụ trách.');
  }

  private branch(n: ConditionNode): string {
    const hit = n.branches.find((b) => matches(this.def, b, this.state.data));
    this.history.push({ type: 'branch', nodeId: n.id, nodeName: n.name, details: { branch: hit?.id ?? 'else' } });
    return hit?.id ?? 'else';
  }

  open(n: StepNode, resume: boolean) {
    const { userIds, replaced } = pickAssignees(this.def, n, this.ctx);
    if (!userIds.length) {
      throw new EngineError('NO_ASSIGNEE', `Bước "${n.name}" không tìm được người xử lý phù hợp. Hãy nhờ Quản trị kiểm tra.`);
    }
    if (replaced) this.history.push({ type: 'replaced', nodeId: n.id, nodeName: n.name, details: { userIds, reason: replaced } });
    // Kết quả ký thay chỉ giữ khi người ký thay không phải cũng đang được giao ở bước này.
    const kept = resume ? (this.state.partials[n.id] ?? []).filter((s) => !(s.by && userIds.includes(s.by)) && !this.changedSince(s.snapshot ?? {}).length) : [];
    let slots: Slot[] = userIds.map((userId) => kept.find((s) => s.userId === userId) ?? { userId, status: 'open' });
    // Không bao giờ tự qua bước: nếu không còn ai phải bấm thì mọi người làm lại.
    if (!slots.some((s) => s.status === 'open')) slots = userIds.map((userId) => ({ userId, status: 'open' }));
    const count = (this.state.openCounts[n.id] ?? 0) + 1;
    Object.assign(this.state, { status: 'running', nodeId: n.id, slots, partials: {} });
    this.state.openCounts[n.id] = count;
    const waiting = slots.filter((s) => s.status === 'open').map((s) => s.userId);
    this.opened = { nodeId: n.id, name: n.name, kind: n.type, userIds: waiting, due: n.due, count };
    this.history.push({ type: 'step_opened', nodeId: n.id, nodeName: n.name, details: { userIds: waiting } });
  }

  openSupplement(nodeId: string) {
    const userId = substituteOf(this.ctx, this.ctx.creatorId);
    const count = (this.state.openCounts[nodeId] ?? 0) + 1;
    this.state.openCounts[nodeId] = count;
    Object.assign(this.state, { status: 'needs_info', nodeId, slots: [{ userId, status: 'open' }] });
    this.opened = { nodeId, name: 'Bổ sung', kind: 'supplement', userIds: [userId], due: SUPPLEMENT_DUE, count };
  }

  finish(status: 'completed' | 'rejected' | 'cancelled') {
    Object.assign(this.state, { status, nodeId: null, slots: [], partials: {}, rework: null });
    if (status === 'completed') this.history.push({ type: 'completed' });
  }

  /** Hoàn tất khối hiện tại rồi đi tiếp; nếu khối này vừa được trả lại thì giữ các kết quả còn hợp lệ. */
  leave(nodeId: string, handle: string) {
    const keep = this.state.rework?.target === nodeId ? this.state.rework.returner : null;
    this.state.rework = null;
    this.advance(this.target(nodeId, handle), keep);
  }
}

/** Người này đã có phần trong bước đang mở: được giao, hoặc đã ký thay người khác. */
const tookPart = (slots: Slot[], userId: string) => slots.some((x) => x.status !== 'closed' && (x.userId === userId || (x.by === userId && x.status === 'done')));

/** Đi theo bảng thay thế tới người đang dùng được. */
export function substituteOf(ctx: Context, userId: string): string {
  const seen = new Set<string>();
  let id = userId;
  while (ctx.org.substitutes[id] && !seen.has(id) && ctx.org.users.find((u) => u.id === id)?.status === 'locked') {
    seen.add(id);
    id = ctx.org.substitutes[id]!;
  }
  return id;
}

const needReason = (reason: string | undefined) => {
  const r = reason?.trim();
  if (!r) throw new EngineError('REASON_REQUIRED', 'Hãy nhập lý do.');
  return r.slice(0, 2000);
};

export function start(def: Definition, data: Data, ctx: Context): Result {
  const begin = def.nodes.find((n) => n.type === 'start');
  if (!begin) throw new EngineError('BROKEN_FLOW', 'Sơ đồ thiếu khối Bắt đầu.');
  const turn = new Turn(
    def,
    {
      status: 'running', nodeId: begin.id, slots: [], completions: {}, partials: {}, openCounts: {}, rework: null,
      data: checkData(def, begin.id, {}, data, ctx.org, { complete: true }),
    },
    ctx,
  );
  turn.history.push({ type: 'submitted', userId: ctx.creatorId });
  turn.leave(begin.id, 'next');
  return turn.result;
}

export function act(def: Definition, state: TicketState, action: Action, ctx: Context): Result {
  if (state.status !== 'running' && state.status !== 'needs_info') throw new EngineError('NOT_ALLOWED', 'Phiếu này đã kết thúc.');
  const turn = new Turn(def, state, ctx);
  const s = turn.state;
  const mine = () => {
    const slot = s.slots.find((x) => x.userId === action.userId && x.status === 'open');
    if (!slot) throw new EngineError('NOT_ASSIGNED', 'Việc này không chờ bạn xử lý.');
    return slot;
  };

  switch (action.type) {
    case 'withdraw': {
      if (action.userId !== ctx.creatorId) throw new EngineError('NOT_ALLOWED', 'Chỉ người tạo mới thu hồi được phiếu.');
      if (s.progressed || Object.keys(s.completions).length || s.slots.some((x) => x.status === 'done')) {
        throw new EngineError('NOT_ALLOWED', 'Đã có người xử lý phiếu nên không thu hồi được. Hãy nhờ người phụ trách hủy.');
      }
      turn.finish('cancelled');
      turn.history.push({ type: 'withdrawn', userId: action.userId });
      return turn.result;
    }
    case 'cancel': {
      const reason = needReason(action.reason);
      turn.finish('cancelled');
      turn.history.push({ type: 'cancelled', userId: action.userId, reason });
      return turn.result;
    }
    case 'reassign': {
      const n = turn.node(s.nodeId);
      const slot = s.slots.find((x) => x.userId === action.from && x.status === 'open');
      if (!slot || !isStep(n)) throw new EngineError('NOT_ALLOWED', 'Việc này không còn chờ người đó.');
      const to = ctx.org.users.find((u) => u.id === action.to);
      if (!to || to.status === 'locked') throw new EngineError('NOT_ALLOWED', 'Không giao được cho người này.');
      if (n.type === 'approve' && to.id === ctx.creatorId) throw new EngineError('NOT_ALLOWED', 'Người tạo không thể tự duyệt phiếu của mình.');
      if (tookPart(s.slots, to.id)) throw new EngineError('NOT_ALLOWED', 'Người này đã có phần trong bước, kể cả khi xử lý thay người khác.');
      slot.userId = to.id;
      turn.opened = { nodeId: n.id, name: n.name, kind: n.type, userIds: [to.id], due: n.due, count: s.openCounts[n.id] ?? 1 };
      turn.history.push({ type: 'reassigned', userId: action.userId, nodeId: n.id, nodeName: n.name, details: { from: action.from, to: to.id } });
      return turn.result;
    }
    case 'resubmit': {
      if (s.status !== 'needs_info' || !s.nodeId) throw new EngineError('NOT_ALLOWED', 'Phiếu không ở trạng thái chờ bổ sung.');
      mine();
      s.data = checkData(def, s.nodeId, s.data, action.data ?? {}, ctx.org, { complete: true });
      turn.history.push({ type: 'resubmitted', userId: action.userId });
      turn.leave(s.nodeId, 'next');
      return turn.result;
    }
    case 'button': {
      const n = turn.node(s.nodeId);
      const slot = mine();
      const button = isStep(n) ? n.buttons.find((b) => b.id === action.buttonId) : undefined;
      if (!isStep(n) || !button) throw new EngineError('NOT_ALLOWED', 'Nút này không có ở bước hiện tại.');
      if (action.by) {
        if (n.type === 'approve' && action.by === ctx.creatorId) throw new EngineError('NOT_ALLOWED', 'Người tạo không thể duyệt thay cho phiếu của mình.');
        if (tookPart(s.slots, action.by)) throw new EngineError('NOT_ALLOWED', 'Bạn đã có phần trong bước này nên không làm thay người khác được.');
      } else if (s.slots.some((x) => x.by === action.userId && x.status === 'done')) {
        throw new EngineError('NOT_ALLOWED', 'Bạn đã xử lý thay người khác ở bước này nên không xử lý thêm được.');
      }
      const entry = {
        userId: action.by ?? action.userId, nodeId: n.id, nodeName: n.name, button: button.label,
        ...(action.by ? { details: { onBehalfOf: action.userId } } : {}),
      };

      if (button.kind === 'reject') {
        const reason = needReason(action.reason);
        turn.finish('rejected');
        turn.history.push({ type: 'rejected', ...entry, reason });
        return turn.result;
      }
      if (button.kind === 'return') {
        const reason = needReason(action.reason);
        turn.history.push({ type: 'returned', ...entry, reason });
        const partials = { [n.id]: s.slots.filter((x) => x.status === 'done') };
        const to = turn.node(turn.target(n.id, button.id));
        delete s.completions[n.id];
        delete s.completions[to.id];
        if (to.type === 'start') turn.openSupplement(to.id);
        else if (isStep(to)) turn.open(to, false);
        else throw new EngineError('BROKEN_FLOW', 'Nút trả lại phải nối về một bước hoặc người tạo.');
        s.partials = partials;
        s.rework = { target: to.id, returner: n.id };
        return turn.result;
      }

      s.data = checkData(def, n.id, s.data, action.data ?? {}, ctx.org, { complete: true });
      const reason = action.reason?.trim().slice(0, 2000) || undefined;
      turn.history.push({ type: 'acted', ...entry, reason });
      Object.assign(slot, { status: 'done', snapshot: turn.snapshot(n.id), ...(action.by ? { by: action.by } : {}) });
      if (n.mode === 'all' && s.slots.some((x) => x.status === 'open')) return turn.result;
      s.completions[n.id] = {
        buttonId: button.id,
        snapshot: turn.snapshot(n.id),
        userIds: s.slots.filter((x) => x.status === 'done').map((x) => x.userId),
      };
      s.progressed = true;
      turn.leave(n.id, button.id);
      return turn.result;
    }
  }
}

/**
 * Chuyển việc đang mở của người vừa bị khóa sang người nhận thay (hoặc người dự phòng nếu người nhận chính là người tạo phiếu).
 * Trả về null khi không có ai nhận được; việc giữ nguyên để Quản trị xử lý.
 */
export function handover(def: Definition, state: TicketState, from: string, ctx: Context): Result | null {
  const turn = new Turn(def, state, ctx);
  const s = turn.state;
  const index = s.slots.findIndex((x) => x.userId === from && x.status === 'open');
  if (index < 0 || !s.nodeId) return null;
  const n = turn.node(s.nodeId);
  // Người đã ký thay trong bước này không nhận thêm phần nữa, trừ khi không còn ai khác.
  const signedFor = s.slots.flatMap((x) => (x.status === 'done' && x.by ? [x.by] : []));
  const find = (exclude: string[]) => (isStep(n) ? pickAssignees(def, { ...n, assignee: { kind: 'users', userIds: [from] } }, ctx, exclude).userIds[0] : substituteOf(ctx, from));
  const to = find(signedFor) ?? find([]);
  if (!to || to === from) return null;

  s.slots.splice(index, 1);
  // Không còn ai khác: mở lại phần họ đã ký thay để một người không thành hai chữ ký.
  for (const x of s.slots) if (x.by === to && x.status === 'done') Object.assign(x, { status: 'open', by: undefined, snapshot: undefined });
  const existing = s.slots.find((x) => x.userId === to);
  let assigned = !existing;
  if (!existing) s.slots.splice(index, 0, { userId: to, status: 'open' });
  else if (!s.slots.some((x) => x.status === 'open')) {
    // Người nhận đã đồng ý trước đó: phải xác nhận lại thay cho phần của người bị khóa.
    Object.assign(existing, { status: 'open', by: undefined, snapshot: undefined });
    assigned = true;
  }
  const [name, kind, due] = isStep(n) ? [n.name, n.type, n.due] as const : ['Bổ sung', 'supplement', SUPPLEMENT_DUE] as const;
  if (assigned) turn.opened = { nodeId: n.id, name, kind, userIds: [to], due, count: s.openCounts[n.id] ?? 1 };
  turn.history.push({ type: 'reassigned', nodeId: n.id, nodeName: name, details: { from, to, locked: true } });
  return turn.result;
}
