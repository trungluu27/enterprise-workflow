'use client';
import '@xyflow/react/dist/style.css';
import { type Definition, type FlowNode, type Issue } from '@ew/engine';
import {
  Background, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider,
  type Edge as RfEdge, type Node as RfNode, type NodeProps,
} from '@xyflow/react';
import { memo, useMemo } from 'react';
import { buttonKind, isStep } from '@/lib/edit';
import { useSession } from '@/lib/session';
import { cx } from './kit';

export interface CardData extends Record<string, unknown> {
  node: FlowNode;
  who: string;
  labels: Record<string, string>;
  connected: string[];
  issues: number;
  tone: 'current' | 'passed' | 'idle';
}
type CardNode = RfNode<CardData, 'card'>;

const kindColor = { forward: 'text-pen', return: 'text-wait', reject: 'text-stamp' } as const;

const Card = memo(function Card({ data, selected }: NodeProps<CardNode>) {
  const { node: n, who, labels, connected, issues, tone } = data;
  const frame = cx(
    'relative border-2 text-left text-sm',
    n.type === 'start' ? 'bg-ink text-white' : 'bg-paper',
    issues ? 'border-stamp' : tone === 'current' ? 'border-pen' : selected ? 'border-pen' : tone === 'passed' ? 'border-done' : 'border-line',
    (tone === 'current' || selected) && 'shadow-[0_0_0_4px_var(--color-pen-soft)]',
  );
  const badge = issues > 0 && <span className="absolute -top-3 -right-3 grid size-6 place-items-center rounded-full bg-stamp text-xs font-bold text-white" title={`${issues} lỗi`}>{issues}</span>;
  const into = <Handle type="target" position={Position.Left} id="in" />;
  const row = (id: string, text: string, color = '') => (
    <div key={id} className={cx('relative border-t border-line px-3 py-1.5 pr-4 text-right font-medium', color)}>
      {text}
      <Handle type="source" position={Position.Right} id={id} className={cx(!connected.includes(id) && 'missing')} />
    </div>
  );
  if (n.type === 'start') {
    return <div className={cx(frame, 'rounded-full px-5 py-3 font-semibold')}>{into}Bắt đầu<Handle type="source" position={Position.Right} id="next" className={cx(!connected.includes('next') && 'missing')} />{badge}</div>;
  }
  if (n.type === 'end') {
    return <div className={cx(frame, 'rounded-full px-5 py-3 font-semibold', n.result === 'completed' ? 'text-done' : 'text-stamp')}>{into}{n.result === 'completed' ? 'Hoàn thành' : 'Từ chối'}{badge}</div>;
  }
  if (n.type === 'condition') {
    return (
      <div className={cx(frame, 'w-56 rounded-2xl')}>
        {into}{badge}
        <p className="px-3 py-2 font-semibold break-words">{n.name}</p>
        {n.branches.map((b) => row(b.id, labels[b.id] ?? ''))}
        {row('else', 'Còn lại', 'text-muted')}
      </div>
    );
  }
  return (
    <div className={cx(frame, 'w-56 rounded-md')}>
      {into}{badge}
      <div className={cx('px-3 py-2', tone === 'current' && 'bg-pen-soft')}>
        <p className="font-semibold break-words">{n.name || 'Chưa đặt tên'}</p>
        <p className="break-words text-muted">{who}</p>
        <p className="text-muted">{n.type === 'approve' ? 'Duyệt' : 'Làm việc'}{n.due && `, hạn ${n.due.amount} ${n.due.unit === 'day' ? 'ngày' : 'giờ'}`}</p>
      </div>
      {n.buttons.map((b) => row(b.id, b.label, kindColor[b.kind]))}
    </div>
  );
});
export const nodeTypes = { card: Card };

export const opText = { '=': 'là', '!=': 'khác', '>': '>', '>=': '≥', '<': '<', '<=': '≤' } as const;

/** Đổi định nghĩa quy trình thành dữ liệu cho thư viện vẽ. */
export function useFlow(def: Definition, o: { issues?: Issue[]; current?: string | null; passed?: string[]; hideReturns?: boolean; selected?: string | null }) {
  const { org } = useSession();
  return useMemo(() => {
    const person = (id: string) => org.users.find((u) => u.id === id)?.name ?? 'Người đã rời công ty';
    const who = (n: FlowNode) => {
      if (!isStep(n)) return '';
      const a = n.assignee;
      if (a.kind === 'manager') return 'Quản lý trực tiếp của người tạo';
      if (a.kind === 'creator') return 'Người tạo phiếu';
      if (a.kind === 'departmentHead') return a.departmentId ? `Trưởng phòng ${org.departments.find((d) => d.id === a.departmentId)?.name ?? '(đã xóa)'}` : 'Chưa chọn phòng ban';
      if (!a.userIds.length) return 'Chưa chọn người';
      return a.userIds.map(person).join(', ') + (a.userIds.length > 1 ? (n.mode === 'all' ? ' (tất cả)' : ' (một người bất kỳ)') : '');
    };
    const nodes: CardNode[] = def.nodes.map((n) => ({
      // Khối luôn nằm trên đường nối, để đường chạy ngang không che chấm nối dây.
      id: n.id, type: 'card', zIndex: 10, position: { x: n.x, y: n.y }, selected: o.selected === n.id, deletable: n.type !== 'start',
      data: {
        node: n, who: who(n),
        labels: n.type === 'condition' ? Object.fromEntries(n.branches.map((b) => {
          const f = def.fields.find((x) => x.id === b.fieldId);
          return [b.id, f ? `${f.label} ${opText[b.op]} ${typeof b.value === 'number' ? b.value.toLocaleString('vi-VN') : b.value}` : 'Chưa đặt điều kiện'];
        })) : {},
        connected: def.edges.filter((e) => e.from === n.id).map((e) => e.handle),
        issues: o.issues?.filter((i) => i.nodeId === n.id).length ?? 0,
        tone: o.current === n.id ? 'current' : o.passed?.includes(n.id) ? 'passed' : 'idle',
      },
    }));
    const edges: RfEdge[] = def.edges.flatMap((e) => {
      const kind = buttonKind(def, e.from, e.handle);
      if (kind === 'return' && o.hideReturns) return [];
      const color = kind === 'return' ? 'var(--color-wait)' : kind === 'reject' ? 'var(--color-stamp)' : 'var(--color-pen)';
      return [{
        id: e.id, source: e.from, sourceHandle: e.handle, target: e.to, targetHandle: 'in', type: 'smoothstep', zIndex: 0, interactionWidth: 14,
        style: { stroke: color, strokeWidth: 1.8, strokeDasharray: kind === 'return' ? '6 5' : undefined, opacity: kind === 'forward' ? 1 : 0.55 },
        markerEnd: { type: MarkerType.ArrowClosed, color },
      }];
    });
    return { nodes, edges };
  }, [def, org, o.issues, o.current, o.passed, o.hideReturns, o.selected]);
}

/** Sơ đồ chỉ xem. */
export function FlowView({ def, current, passed }: { def: Definition; current?: string | null; passed?: string[] }) {
  const { nodes, edges } = useFlow(def, { current, passed });
  return (
    <ReactFlowProvider>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.12 }} minZoom={0.15} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} aria-label="Sơ đồ quy trình">
        <Background gap={20} /><Controls showInteractive={false} />
      </ReactFlow>
    </ReactFlowProvider>
  );
}
