import type { Definition, Edge, FlowNode, StepNode } from './types';
import { titleTokens } from './values';

export interface Issue {
  code: string;
  message: string;
  nodeId?: string;
  fieldId?: string;
}

const isStep = (n: FlowNode | undefined): n is StepNode => n?.type === 'approve' || n?.type === 'work';
export const nodeName = (n: FlowNode) =>
  n.type === 'start' ? 'Bắt đầu' : n.type === 'end' ? (n.result === 'completed' ? 'Hoàn thành' : 'Từ chối') : n.name || 'Chưa đặt tên';

/** Các đầu ra mà một khối phải nối. */
export function handlesOf(n: FlowNode): string[] {
  if (n.type === 'start') return ['next'];
  if (n.type === 'condition') return [...n.branches.map((b) => b.id), 'else'];
  return isStep(n) ? n.buttons.map((b) => b.id) : [];
}

const duplicates = (xs: string[]) => {
  const keys = xs.map((x) => x.trim().toLowerCase());
  return keys.some((k, i) => k && keys.indexOf(k) !== i);
};

/** Trả về mọi lỗi khiến quy trình chưa phát hành được. Danh sách trống nghĩa là hợp lệ. */
export function validateDefinition(def: Definition): Issue[] {
  const issues: Issue[] = [];
  const byId = new Map(def.nodes.map((n) => [n.id, n]));
  const start = def.nodes.find((n) => n.type === 'start');
  const steps = def.nodes.filter(isStep);
  const out = (id: string) => def.edges.filter((e) => e.from === id && byId.has(e.to));
  const kindOf = (e: Edge) => {
    const n = byId.get(e.from);
    return isStep(n) ? n.buttons.find((b) => b.id === e.handle)?.kind : undefined;
  };
  const walk = (from: string[], follow: (e: Edge) => boolean, reverse = false) => {
    const seen = new Set(from);
    const queue = [...from];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      for (const e of def.edges) {
        const [a, b] = reverse ? [e.to, e.from] : [e.from, e.to];
        if (a === id && byId.has(b) && !seen.has(b) && follow(e)) {
          seen.add(b);
          queue.push(b);
        }
      }
    }
    return seen;
  };
  const onward = (e: Edge) => kindOf(e) !== 'return' && kindOf(e) !== 'reject';

  // --- Form ---
  if (duplicates(def.fields.map((f) => f.label))) issues.push({ code: 'DUPLICATE_LABEL', message: 'Có hai trường trùng tên.' });
  const places = new Set([start?.id, ...steps.map((s) => s.id)]);
  for (const f of def.fields) {
    const add = (code: string, message: string) => issues.push({ code, message: `Trường "${f.label || 'chưa đặt tên'}": ${message}`, fieldId: f.id });
    if (!f.label.trim()) add('FIELD_NO_LABEL', 'cần có tên.');
    if (/[{}]/.test(f.label)) add('FIELD_BAD_LABEL', 'tên không được chứa dấu { }.');
    if (f.type === 'select' && (!f.options?.length || f.options.some((o) => !o.trim()) || duplicates(f.options))) add('FIELD_OPTIONS', 'cần ít nhất một lựa chọn, không trống và không trùng.');
    if (f.type === 'table') {
      const cols = f.columns ?? [];
      if (!cols.length || cols.some((c) => !c.label.trim()) || duplicates(cols.map((c) => c.label))) add('FIELD_COLUMNS', 'bảng cần ít nhất một cột, tên cột không trống và không trùng.');
      if (cols.filter((c) => c.sum).length > 1 || cols.some((c) => c.sum && c.type !== 'money')) add('FIELD_SUM', 'chỉ cộng được một cột tiền.');
    }
    const at = f.fillAt.filter((id) => places.has(id));
    if (!at.length) add('FIELD_NOWHERE', 'chưa chọn nơi điền.');
    if (f.important && at.length > 1) add('IMPORTANT_MANY_PLACES', 'là trường quan trọng nên chỉ được điền ở một nơi.');
    if (f.important && steps.some((s) => s.mode === 'all' && at.includes(s.id))) add('ALL_FILLS_IMPORTANT', 'là trường quan trọng nên không điền ở bước cần tất cả cùng xử lý.');
  }
  const labels = new Set(def.fields.filter((f) => f.type !== 'file').map((f) => f.label.trim()));
  if (!def.titleTemplate.trim()) issues.push({ code: 'NO_TITLE', message: 'Chưa có mẫu tiêu đề phiếu.' });
  for (const t of titleTokens(def.titleTemplate)) {
    if (!labels.has(t)) issues.push({ code: 'TITLE_UNKNOWN_FIELD', message: `Tiêu đề phiếu nhắc tới "${t}" nhưng form không có trường này.` });
  }

  // --- Khối ---
  if (def.nodes.filter((n) => n.type === 'start').length !== 1 || !start) {
    issues.push({ code: 'NO_START', message: 'Sơ đồ phải có đúng một khối Bắt đầu.' });
    return issues;
  }
  if (def.nodes.length > 100) issues.push({ code: 'TOO_MANY', message: 'Sơ đồ tối đa 100 khối.' });
  for (const n of def.nodes) {
    const add = (code: string, message: string) => issues.push({ code, message: `"${nodeName(n)}": ${message}`, nodeId: n.id });
    const edges = out(n.id);
    const label = (h: string) =>
      isStep(n) ? `nút "${n.buttons.find((b) => b.id === h)?.label}"` : n.type === 'condition' ? (h === 'else' ? 'nhánh Còn lại' : 'một nhánh') : 'đầu ra';
    for (const h of handlesOf(n)) {
      const found = edges.filter((e) => e.handle === h);
      if (found.length !== 1) add('UNCONNECTED', found.length ? `${label(h)} nối tới nhiều nơi.` : `${label(h)} chưa được nối.`);
    }
    for (const e of edges) {
      const to = byId.get(e.to)!;
      const kind = kindOf(e);
      const ok =
        kind === 'return' ? to.type === 'start' || isStep(to)
        : kind === 'reject' ? to.type === 'end' && to.result === 'rejected'
        : to.type !== 'start' && !(to.type === 'end' && (to.result === 'rejected' || n.type === 'start'));
      if (!ok && handlesOf(n).includes(e.handle)) add('BAD_TARGET', `${label(e.handle)} không nối được tới "${nodeName(to)}".`);
      else if (kind === 'return' && isStep(to) && (to.id === n.id || !walk([to.id], onward).has(n.id))) {
        add('RETURN_NOT_BACK', `${label(e.handle)} phải trả về một bước đứng trước.`);
      }
    }
    if (isStep(n)) {
      if (!n.name.trim()) add('NO_NAME', 'cần có tên bước.');
      if (!n.buttons.length || n.buttons.length > 6) add('BUTTON_COUNT', 'cần từ 1 đến 6 nút.');
      if (n.buttons.some((b) => !b.label.trim()) || duplicates(n.buttons.map((b) => b.label))) add('BUTTON_LABEL', 'tên nút không được trống hoặc trùng.');
      const forward = n.buttons.filter((b) => b.kind === 'forward').length;
      if (!forward) add('NO_FORWARD', 'cần ít nhất một nút Đi tiếp.');
      if (n.mode === 'all' && forward > 1) add('ALL_MANY_FORWARD', 'bước cần tất cả cùng xử lý chỉ có một nút Đi tiếp.');
      if (n.type === 'work' && n.buttons.some((b) => b.kind === 'reject')) add('WORK_REJECTS', 'bước Làm việc không có nút Từ chối.');
      if ((n.assignee.kind === 'users' && !n.assignee.userIds.length) || (n.assignee.kind === 'departmentHead' && !n.assignee.departmentId)) add('NO_ASSIGNEE', 'chưa chọn người làm.');
      if (n.type === 'approve' && n.assignee.kind === 'creator') add('CREATOR_APPROVES', 'người tạo không thể tự duyệt.');
      if (n.due && (!Number.isInteger(n.due.amount) || n.due.amount < 1 || n.due.amount > 365)) add('BAD_DUE', 'thời hạn phải từ 1 đến 365.');
    }
    if (n.type === 'condition') {
      if (!n.branches.length) add('NO_BRANCH', 'cần ít nhất một nhánh điều kiện.');
      for (const b of n.branches) {
        const f = def.fields.find((x) => x.id === b.fieldId);
        const numeric = f && (f.type === 'number' || f.type === 'money' || (f.type === 'table' && f.columns?.some((c) => c.sum)));
        if (!f || (!numeric && f.type !== 'select')) {
          add('CONDITION_FIELD', 'chọn trường số, tiền, bảng có cột cộng hoặc trường chọn một.');
          continue;
        }
        if (numeric ? typeof b.value !== 'number' || !Number.isFinite(b.value) : !f.options?.includes(String(b.value)) || !['=', '!='].includes(b.op)) {
          add('CONDITION_VALUE', `giá trị so sánh với "${f.label}" chưa hợp lệ.`);
        }
        if (!f.required) add('CONDITION_FIELD_OPTIONAL', `trường "${f.label}" phải bắt buộc vì dùng trong điều kiện.`);
        if (!f.important) add('CONDITION_FIELD_NOT_IMPORTANT', `trường "${f.label}" phải là trường quan trọng vì dùng trong điều kiện.`);
        // Bỏ các đường đi tiếp ra khỏi nơi điền; nếu vẫn tới được điều kiện thì có lúc trường còn trống.
        const blind = walk([start.id], (e) => !(f.fillAt.includes(e.from) && kindOf(e) !== 'return' && kindOf(e) !== 'reject'));
        if (blind.has(n.id)) add('CONDITION_FIELD_MAYBE_EMPTY', `có đường đi tới đây mà "${f.label}" chưa được điền.`);
      }
    }
  }

  // --- Đường đi ---
  const reachable = walk([start.id], () => true);
  const ends = def.nodes.filter((n) => n.type === 'end').map((n) => n.id);
  const leadsToEnd = walk(ends, () => true, true);
  for (const n of def.nodes) {
    if (!reachable.has(n.id)) issues.push({ code: 'UNREACHABLE', message: `"${nodeName(n)}": không có đường nào từ Bắt đầu tới đây.`, nodeId: n.id });
    else if (!leadsToEnd.has(n.id)) issues.push({ code: 'DEAD_END', message: `"${nodeName(n)}": đi vào đây thì không bao giờ kết thúc.`, nodeId: n.id });
  }
  const completed = (ids: Set<string>) => def.nodes.some((n) => n.type === 'end' && n.result === 'completed' && ids.has(n.id));
  if (!completed(walk([start.id], onward))) issues.push({ code: 'NO_COMPLETION', message: 'Không có đường nào đi tới Hoàn thành.' });
  if (completed(walk([start.id], (e) => !isStep(byId.get(e.from))))) issues.push({ code: 'NO_STEP', message: 'Có đường đi tới Hoàn thành mà không qua bước nào.' });

  const fromCondition = (e: Edge) => byId.get(e.from)?.type === 'condition' && byId.get(e.to)?.type === 'condition';
  for (const n of def.nodes) {
    if (n.type !== 'condition') continue;
    if (out(n.id).some((e) => fromCondition(e) && walk([e.to], fromCondition).has(n.id))) {
      issues.push({ code: 'CONDITION_LOOP', message: `"${nodeName(n)}": vòng lặp chỉ gồm các khối Điều kiện sẽ không bao giờ dừng.`, nodeId: n.id });
    }
  }
  return issues;
}
