import { newStep, START, type ButtonKind, type ConditionNode, type Definition, type Edge, type Field, type FlowNode, type StepNode } from '@ew/engine';

/** Các thao tác sửa sơ đồ. Đều trả về bản mới để hoàn tác được bằng cách giữ lại bản cũ. */
export const isStep = (n: FlowNode | undefined): n is StepNode => n?.type === 'approve' || n?.type === 'work';
const uid = () => `n${crypto.randomUUID().replaceAll('-', '').slice(0, 10)}`;
export const newId = uid;

const mapNode = (d: Definition, id: string, fn: (n: FlowNode) => FlowNode): Definition => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? fn(n) : n)) });
export const patchNode = (d: Definition, id: string, patch: Partial<StepNode> | Partial<ConditionNode> | { result: 'completed' | 'rejected' } | { x: number; y: number }) =>
  mapNode(d, id, (n) => ({ ...n, ...patch }) as FlowNode);

export function buttonKind(d: Definition, from: string, handle: string): ButtonKind {
  const n = d.nodes.find((x) => x.id === from);
  return (isStep(n) && n.buttons.find((b) => b.id === handle)?.kind) || 'forward';
}

export function canConnect(d: Definition, from: string, handle: string, to: string): boolean {
  const target = d.nodes.find((n) => n.id === to);
  if (!target) return false;
  const kind = buttonKind(d, from, handle);
  if (kind === 'return') return to !== from && (target.type === 'start' || isStep(target));
  if (kind === 'reject') return target.type === 'end' && target.result === 'rejected';
  if (target.type === 'start') return false;
  return target.type !== 'end' || (target.result === 'completed' && from !== START);
}

export const connect = (d: Definition, from: string, handle: string, to: string): Definition => ({
  ...d,
  edges: [...d.edges.filter((e) => !(e.from === from && e.handle === handle)), { id: `${from}-${handle}`, from, handle, to }],
});
export const removeEdge = (d: Definition, id: string): Definition => ({ ...d, edges: d.edges.filter((e) => e.id !== id) });

export type NewNode = 'approve' | 'work' | 'condition' | 'completed' | 'rejected';
export function addNode(d: Definition, type: NewNode, at: { x: number; y: number }, onEdge?: string): { def: Definition; id: string } {
  const id = uid();
  let node: FlowNode;
  let edges: Edge[] = [];
  if (type === 'approve' || type === 'work') {
    const rejected = d.nodes.find((n) => n.type === 'end' && n.result === 'rejected')?.id;
    const n = d.nodes.filter((x) => x.type === type).length + 1;
    ({ node, edges } = newStep(type, id, type === 'approve' ? `Bước duyệt ${n}` : `Bước làm việc ${n}`, at, rejected));
  } else if (type === 'condition') node = { id, type, name: 'Điều kiện', ...at, branches: [{ id: uid(), fieldId: '', op: '>=', value: 0 }] };
  else node = { id, type: 'end', result: type, ...at };
  let def: Definition = { ...d, nodes: [...d.nodes, node], edges: [...d.edges, ...edges] };

  const edge = d.edges.find((e) => e.id === onEdge);
  if (edge && node.type !== 'end' && buttonKind(d, edge.from, edge.handle) === 'forward') {
    const out = node.type === 'condition' ? 'else' : `${id}_tiep`;
    def = connect(connect(def, edge.from, edge.handle, id), id, out, edge.to);
  }
  return { def, id };
}

export function removeNode(d: Definition, id: string): Definition {
  if (id === START || d.nodes.find((n) => n.id === id)?.type === 'start') return d;
  return {
    ...d,
    nodes: d.nodes.filter((n) => n.id !== id),
    edges: d.edges.filter((e) => e.from !== id && e.to !== id),
    fields: d.fields.map((f) => (f.fillAt.includes(id) ? { ...f, fillAt: f.fillAt.filter((x) => x !== id) } : f)),
  };
}

const editButtons = (d: Definition, nodeId: string, fn: (n: StepNode) => StepNode['buttons']) =>
  mapNode(d, nodeId, (n) => (isStep(n) ? { ...n, buttons: fn(n) } : n));
export const addButton = (d: Definition, nodeId: string) => editButtons(d, nodeId, (n) => [...n.buttons, { id: uid(), label: `Nút ${n.buttons.length + 1}`, kind: 'forward' }]);
export const renameButton = (d: Definition, nodeId: string, id: string, label: string) => editButtons(d, nodeId, (n) => n.buttons.map((b) => (b.id === id ? { ...b, label } : b)));
export const removeButton = (d: Definition, nodeId: string, id: string): Definition => ({
  ...editButtons(d, nodeId, (n) => n.buttons.filter((b) => b.id !== id)),
  edges: d.edges.filter((e) => !(e.from === nodeId && e.handle === id)),
});
export function setButtonKind(d: Definition, nodeId: string, id: string, kind: ButtonKind): Definition {
  const next = editButtons(d, nodeId, (n) => n.buttons.map((b) => (b.id === id ? { ...b, kind } : b)));
  const kept = next.edges.filter((e) => !(e.from === nodeId && e.handle === id) || canConnect(next, nodeId, id, e.to));
  const result = { ...next, edges: kept };
  if (kept.some((e) => e.from === nodeId && e.handle === id)) return result;
  // Trả lại và Từ chối có đích mặc định rõ ràng nên nối luôn.
  const to = kind === 'return' ? START : kind === 'reject' ? next.nodes.find((n) => n.type === 'end' && n.result === 'rejected')?.id : undefined;
  return to ? connect(result, nodeId, id, to) : result;
}

export const patchField = (d: Definition, id: string, patch: Partial<Field>): Definition => ({ ...d, fields: d.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
export function toggleFill(d: Definition, fieldId: string, nodeId: string): Definition {
  const f = d.fields.find((x) => x.id === fieldId);
  if (!f) return d;
  if (f.fillAt.includes(nodeId)) return patchField(d, fieldId, { fillAt: f.fillAt.filter((x) => x !== nodeId) });
  return patchField(d, fieldId, { fillAt: f.important ? [nodeId] : [...f.fillAt, nodeId] });
}
export function renameField(d: Definition, id: string, label: string): Definition {
  const old = d.fields.find((f) => f.id === id)?.label;
  return { ...patchField(d, id, { label }), titleTemplate: old ? d.titleTemplate.replaceAll(`{${old}}`, `{${label}}`) : d.titleTemplate };
}
export const conditionFields = (d: Definition) => new Set(d.nodes.flatMap((n) => (n.type === 'condition' ? n.branches.map((b) => b.fieldId) : [])));
/** Trường dùng trong điều kiện luôn bắt buộc, quan trọng và có một nơi điền. */
export function lockConditionFields(d: Definition): Definition {
  const used = conditionFields(d);
  return { ...d, fields: d.fields.map((f) => (used.has(f.id) ? { ...f, required: true, important: true, fillAt: f.fillAt.slice(0, 1) } : f)) };
}

/** Xếp các khối theo cột từ trái sang phải, bỏ qua đường quay ngược. */
export function arrange(d: Definition): Definition {
  const start = d.nodes.find((n) => n.type === 'start');
  if (!start) return d;
  const onward = d.edges.filter((e) => buttonKind(d, e.from, e.handle) !== 'return');
  const level = new Map<string, number>();
  const visit = (id: string, depth: number, trail: Set<string>) => {
    if (trail.has(id) || (level.get(id) ?? -1) >= depth || depth > d.nodes.length) return;
    level.set(id, depth);
    const next = new Set(trail).add(id);
    for (const e of onward) if (e.from === id && d.nodes.some((n) => n.id === e.to)) visit(e.to, depth + 1, next);
  };
  visit(start.id, 0, new Set());
  const last = Math.max(0, ...level.values());
  for (const n of d.nodes) {
    if (n.type === 'end') level.set(n.id, Math.max(1, last));
    else if (!level.has(n.id)) level.set(n.id, last + 1);
  }
  const columns = new Map<number, FlowNode[]>();
  for (const n of d.nodes) columns.set(level.get(n.id)!, [...(columns.get(level.get(n.id)!) ?? []), n]);
  const place = new Map<string, { x: number; y: number }>();
  for (const [c, nodes] of columns) {
    const height = 260;
    nodes.forEach((n, i) => place.set(n.id, { x: c * 320, y: Math.round((i - (nodes.length - 1) / 2) * height) }));
  }
  return { ...d, nodes: d.nodes.map((n) => ({ ...n, ...place.get(n.id)! })) };
}
