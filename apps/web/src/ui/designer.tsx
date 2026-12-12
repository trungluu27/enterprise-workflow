'use client';
import { START, validateDefinition, type Assignee, type ConditionNode, type Definition, type Issue, type StepNode } from '@ew/engine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Background, Controls, MiniMap, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow, type Connection } from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { addButton, addNode, arrange, canConnect, connect, isStep, lockConditionFields, newId, patchNode, removeButton, removeEdge, removeNode, renameButton, setButtonKind, toggleFill, type NewNode } from '@/lib/edit';
import { savesSettled, trackSave } from '@/lib/pending';
import { useSession } from '@/lib/session';
import type { TemplateDetail } from '@/lib/types';
import { FieldsTab } from './designer-fields';
import { PublishTab } from './designer-publish';
import { nodeTypes, opText, useFlow } from './flow-view';
import { MoneyInput, NumberInput } from './form';
import { Button, Check, cx, ErrorNote, Loading, PageHead, SelectInput, Tag, TextInput, useToast } from './kit';

export function DesignerPage({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['template', id], queryFn: () => savesSettled(id).then(() => api<TemplateDetail>('workflow', `/templates/${id}`)), staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false });
  const [epoch, setEpoch] = useState(0);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <ErrorNote error={q.error} />;
  return <ReactFlowProvider key={epoch}><Designer t={q.data} reload={async () => { await q.refetch(); setEpoch((n) => n + 1); }} /></ReactFlowProvider>;
}

export type Commit = (change: (d: Definition) => Definition, merge?: string) => void;

/** Bản nháp với hoàn tác, làm lại và tự lưu. Các lần gõ liên tiếp vào cùng một ô gộp thành một bước hoàn tác. */
type SaveStatus = 'saved' | 'saving' | 'failed' | 'stale';
function useDraft(t: TemplateDetail) {
  const client = useQueryClient();
  const [h, setH] = useState<{ past: Definition[]; now: Definition; future: Definition[]; tag?: string }>({ past: [], now: t.draft, future: [] });
  const commit = useCallback<Commit>((change, merge) => setH((s) => {
    const now = change(s.now);
    if (now === s.now) return s;
    return merge && merge === s.tag ? { ...s, now, future: [] } : { past: [...s.past.slice(-99), s.now], now, future: [], tag: merge };
  }), []);
  const undo = useCallback(() => setH((s) => (s.past.length ? { past: s.past.slice(0, -1), now: s.past.at(-1)!, future: [s.now, ...s.future] } : s)), []);
  const redo = useCallback(() => setH((s) => (s.future.length ? { past: [...s.past, s.now], now: s.future[0]!, future: s.future.slice(1) } : s)), []);

  const revision = useRef(t.revision);
  const savedDef = useRef(t.draft);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const [status, setStatus] = useState<SaveStatus>('saved');
  const latest = useRef(h.now);
  latest.current = h.now;

  /** Lưu lần lượt, không chồng nhau, để số phiên bản luôn khớp. */
  const save = useCallback(() => {
    chain.current = chain.current.catch(() => {}).then(async () => {
      // Lặp tới khi bản trên máy chủ đúng là bản đang thấy, kể cả khi người dùng hoàn tác trong lúc đang lưu.
      for (let def = latest.current; def !== savedDef.current; def = latest.current) {
        setStatus('saving');
        try {
          const r = await api<{ revision: number }>('workflow', `/templates/${t.id}/draft`, { method: 'PUT', body: { revision: revision.current, definition: def } });
          revision.current = r.revision;
          savedDef.current = def;
          client.setQueryData<TemplateDetail>(['template', t.id], (old) => old && { ...old, draft: def, revision: r.revision, hasChanges: true });
          if (latest.current === def) setStatus('saved');
        } catch (e) {
          setStatus(e instanceof ApiError && e.code === 'STALE_DRAFT' ? 'stale' : 'failed');
          throw e;
        }
      }
    });
    return trackSave(t.id, chain.current);
  }, [client, t.id]);

  const stale = status === 'stale';
  useEffect(() => {
    if (h.now === savedDef.current || stale) return;
    const timer = setTimeout(() => save().catch(() => {}), 900);
    return () => clearTimeout(timer);
  }, [h.now, save, stale]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => latest.current !== savedDef.current && e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      // Rời trang trong ứng dụng: lưu nốt phần chưa kịp lưu.
      save().catch(() => {});
    };
  }, [save]);
  return { def: h.now, commit, undo, redo, canUndo: h.past.length > 0, canRedo: h.future.length > 0, status: (status === 'saved' && h.now !== savedDef.current ? 'saving' : status) as SaveStatus, save, revision };
}

type Tab = 'form' | 'flow' | 'publish';
function Designer({ t, reload }: { t: TemplateDetail; reload: () => void }) {
  const draft = useDraft(t);
  const { def, commit, status } = draft;
  const [tab, setTab] = useState<Tab>('form');
  const [selected, setSelected] = useState<string | null>(null);
  const issues = useMemo(() => validateDefinition(def), [def]);
  const jump = (i: Issue) => {
    setTab(i.nodeId ? 'flow' : 'form');
    if (i.nodeId) setSelected(i.nodeId);
  };
  const tabs: [Tab, string][] = [['form', 'Thông tin cần điền'], ['flow', 'Sơ đồ'], ['publish', 'Chạy thử và phát hành']];
  const saveText = { saved: 'Đã lưu nháp', saving: 'Đang lưu', failed: 'Chưa lưu được', stale: 'Bản này đã cũ' }[status];
  return (
    <>
      <PageHead
        title={t.name}
        sub={<span className="flex flex-wrap items-center gap-2"><span>{t.code}</span><Tag className={t.status === 'active' ? 'bg-done-soft text-done' : 'bg-line/60 text-ink'}>{{ draft: 'Chưa phát hành', active: 'Đang dùng', paused: 'Tạm dừng' }[t.status]}</Tag><span aria-live="polite" className={cx(status !== 'saved' && status !== 'saving' && 'text-stamp')}>{saveText}</span></span>}
      />
      {status === 'stale' && <div className="mb-4"><ErrorNote error="Quy trình này vừa được sửa ở nơi khác nên phần bạn sửa sau đó chưa được lưu." action={<Button small onClick={reload}>Tải bản mới nhất</Button>} /></div>}
      {status === 'failed' && <div className="mb-4"><ErrorNote error="Chưa lưu được bản nháp." action={<Button small onClick={() => draft.save().catch(() => {})}>Lưu lại</Button>} /></div>}
      <div role="tablist" className="mb-5 flex gap-5 overflow-x-auto border-b border-line">
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cx('border-b-2 px-1 py-2.5 font-medium whitespace-nowrap', tab === id ? 'border-pen text-pen' : 'border-transparent text-muted hover:text-ink')}>
            {label}{id === 'publish' && issues.length > 0 && <span className="ml-2 rounded-full bg-stamp px-2 py-0.5 text-xs text-white">{issues.length} lỗi</span>}
          </button>
        ))}
      </div>
      {tab === 'form' && <FieldsTab def={def} commit={commit} issues={issues} />}
      {tab === 'flow' && <Canvas {...draft} issues={issues} selected={selected} setSelected={setSelected} />}
      {tab === 'publish' && <PublishTab t={t} def={def} issues={issues} onIssue={jump} save={draft.save} revision={draft.revision} />}
    </>
  );
}

const palette: { type: NewNode; label: string; hint: string }[] = [
  { type: 'approve', label: 'Duyệt', hint: 'Đồng ý, trả lại hoặc từ chối' },
  { type: 'work', label: 'Làm việc', hint: 'Làm xong rồi báo hoàn thành' },
  { type: 'condition', label: 'Điều kiện', hint: 'Rẽ nhánh theo giá trị trên phiếu' },
  { type: 'completed', label: 'Hoàn thành', hint: 'Kết thúc thành công' },
  { type: 'rejected', label: 'Từ chối', hint: 'Kết thúc khi bị từ chối' },
];

function Canvas({ def, commit, undo, redo, canUndo, canRedo, issues, selected, setSelected }: ReturnType<typeof useDraft> & { issues: Issue[]; selected: string | null; setSelected: (id: string | null) => void }) {
  const flow = useReactFlow();
  const toast = useToast();
  const [hideReturns, setHideReturns] = useState(false);
  const [edge, setEdge] = useState<string | null>(null);
  const [editable, setEditable] = useState(true);
  const wrap = useRef<HTMLDivElement>(null);
  const { nodes: built, edges } = useFlow(def, { issues, hideReturns, selected });
  // Trong lúc kéo, vị trí nằm ở trạng thái cục bộ; thả ra mới ghi vào bản nháp.
  const [nodes, setNodes, onNodesChange] = useNodesState(built);
  useEffect(() => setNodes((old) => built.map((n) => ({ ...n, measured: old.find((o) => o.id === n.id)?.measured }))), [built, setNodes]);

  useEffect(() => {
    const m = window.matchMedia('(min-width: 1024px)');
    const apply = () => setEditable(m.matches);
    apply();
    m.addEventListener('change', apply);
    return () => m.removeEventListener('change', apply);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select')) return;
      const z = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z';
      if (z || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        z && !e.shiftKey ? undo() : redo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && (selected || edge)) {
        e.preventDefault();
        if (edge) { commit((d) => removeEdge(d, edge)); setEdge(null); }
        else if (selected === START) toast('Không xóa được khối Bắt đầu', 'bad');
        else { commit((d) => removeNode(d, selected!)); setSelected(null); }
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [commit, edge, redo, selected, setSelected, toast, undo]);

  const insert = (type: NewNode, at: { x: number; y: number }, onEdge?: string) => {
    const r = addNode(def, type, at, onEdge);
    commit(() => r.def);
    setSelected(r.id);
    setEdge(null);
  };
  const drop = (e: DragEvent) => {
    const type = e.dataTransfer.getData('application/ew-node') as NewNode;
    if (!type) return;
    e.preventDefault();
    const under = document.elementsFromPoint(e.clientX, e.clientY).map((x) => x.closest('.react-flow__edge')).find(Boolean);
    const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    insert(type, { x: Math.round(p.x - 110), y: Math.round(p.y - 30) }, under?.getAttribute('data-id') ?? undefined);
  };
  const addCenter = (type: NewNode) => {
    const box = wrap.current!.getBoundingClientRect();
    const p = flow.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
    const shift = def.nodes.filter((n) => Math.abs(n.x - p.x + 110) < 40 && Math.abs(n.y - p.y + 30) < 400).length * 40;
    insert(type, { x: Math.round(p.x - 110 + shift), y: Math.round(p.y - 30 + shift) });
  };
  const node = def.nodes.find((n) => n.id === selected);
  const mine = issues.filter((i) => i.nodeId === selected);

  return (
    <div>
      {!editable && <p className="mb-3 rounded-md bg-wait-soft px-3 py-2 text-wait">Màn hình nhỏ chỉ xem được sơ đồ. Hãy mở bằng máy tính để sửa.</p>}
      <div className="grid gap-3 lg:grid-cols-[148px_minmax(0,1fr)_320px]">
        {editable && (
          <div className="space-y-2" aria-label="Các khối">
            <p className="text-sm text-muted">Kéo vào sơ đồ, hoặc thả lên đường nối để chèn vào giữa.</p>
            {palette.map((p) => (
              <button key={p.type} type="button" draggable title={p.hint} onClick={() => addCenter(p.type)} onDragStart={(e) => { e.dataTransfer.setData('application/ew-node', p.type); e.dataTransfer.effectAllowed = 'copy'; }} className={cx('block w-full cursor-grab border-2 border-line bg-paper px-3 py-2 text-left font-medium hover:border-pen active:cursor-grabbing', p.type === 'condition' ? 'rounded-2xl' : p.type === 'approve' || p.type === 'work' ? 'rounded-md' : 'rounded-full')}>{p.label}</button>
            ))}
          </div>
        )}
        <div>
          {editable && (
            <div className="mb-2 flex flex-wrap items-center gap-1">
              <Button small tone="quiet" disabled={!canUndo} onClick={undo}>Hoàn tác</Button>
              <Button small tone="quiet" disabled={!canRedo} onClick={redo}>Làm lại</Button>
              <Button small tone="quiet" onClick={() => { commit(arrange); setTimeout(() => flow.fitView({ padding: 0.1, duration: 250 }), 60); }}>Tự sắp xếp</Button>
              <Button small tone="quiet" aria-pressed={hideReturns} onClick={() => setHideReturns(!hideReturns)}>{hideReturns ? 'Hiện đường trả lại' : 'Ẩn đường trả lại'}</Button>
              {edge && <Button small tone="danger" onClick={() => { commit((d) => removeEdge(d, edge)); setEdge(null); }}>Xóa đường nối</Button>}
            </div>
          )}
          <div ref={wrap} className="sheet h-[68dvh] min-h-96 overflow-hidden" onDrop={drop} onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}>
            <ReactFlow
              nodes={nodes} edges={edges.map((e) => ({ ...e, selected: e.id === edge }))} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
              fitView fitViewOptions={{ padding: 0.1 }} minZoom={0.15} nodesDraggable={editable} nodesConnectable={editable} deleteKeyCode={null} elevateEdgesOnSelect={false} connectionRadius={36}
              onNodeClick={(_, n) => { setSelected(n.id); setEdge(null); }} onEdgeClick={(_, e) => { setEdge(e.id); setSelected(null); }} onPaneClick={() => { setSelected(null); setEdge(null); }}
              onNodeDragStop={(_, _n, moved) => commit((d) => moved.reduce((x, m) => patchNode(x, m.id, { x: Math.round(m.position.x), y: Math.round(m.position.y) }), d))}
              isValidConnection={(c) => canConnect(def, c.source, c.sourceHandle ?? '', c.target)}
              onConnect={(c: Connection) => c.sourceHandle && commit((d) => connect(d, c.source, c.sourceHandle!, c.target))}
            >
              <Background gap={20} /><Controls showInteractive={false} /><MiniMap pannable zoomable className="hidden xl:block" />
            </ReactFlow>
          </div>
        </div>
        {editable && (
          <aside className="sheet max-h-[76dvh] overflow-y-auto p-4" aria-label="Cấu hình khối">
            {!node ? (
              <div className="space-y-3 text-muted"><p>Bấm vào một khối để cấu hình.</p><p>Kéo từ chấm tròn bên phải của một nút tới khối muốn đi tới. Chấm đỏ là chỗ chưa nối.</p>{issues.length > 0 && <p className="text-stamp">Còn {issues.length} lỗi. Khối có lỗi được viền đỏ.</p>}</div>
            ) : (
              <div key={node.id} className="space-y-4">
                {mine.length > 0 && <ul className="space-y-1 rounded-md bg-stamp-soft px-3 py-2 text-sm text-stamp">{mine.map((i) => <li key={i.code + i.message}>{i.message}</li>)}</ul>}
                {isStep(node) && <StepForm node={node} def={def} commit={commit} />}
                {node.type === 'condition' && <ConditionForm node={node} def={def} commit={commit} />}
                {node.type === 'start' && <StartForm def={def} commit={commit} />}
                {node.type === 'end' && <SelectInput label="Kết quả" value={node.result} onChange={(e) => commit((d) => ({ ...patchNode(d, node.id, { result: e.target.value as 'completed' | 'rejected' }), edges: d.edges.filter((x) => x.to !== node.id) }))} hint="Đổi kết quả sẽ bỏ các đường nối tới khối này."><option value="completed">Hoàn thành</option><option value="rejected">Từ chối</option></SelectInput>}
                {node.type !== 'start' && <Button small tone="danger" onClick={() => { commit((d) => removeNode(d, node.id)); setSelected(null); }}>Xóa khối này</Button>}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

const StartForm = ({ def, commit }: { def: Definition; commit: Commit }) => (
  <><h2>Người tạo gửi phiếu</h2><FillList def={def} commit={commit} nodeId={START} /></>
);

function FillList({ def, commit, nodeId }: { def: Definition; commit: Commit; nodeId: string }) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">Trường cần điền ở đây</legend>
      {def.fields.map((f) => <Check key={f.id} label={f.label || 'Chưa đặt tên'} checked={f.fillAt.includes(nodeId)} hint={f.important && !f.fillAt.includes(nodeId) && f.fillAt.length ? 'Trường quan trọng, chọn ở đây sẽ bỏ nơi điền cũ.' : undefined} onChange={() => commit((d) => toggleFill(d, f.id, nodeId))} />)}
    </fieldset>
  );
}

function StepForm({ node: n, def, commit }: { node: StepNode; def: Definition; commit: Commit }) {
  const { org } = useSession();
  const set = (patch: Partial<StepNode>, merge?: string) => commit((d) => patchNode(d, n.id, patch), merge);
  const a = n.assignee;
  const users = a.kind === 'users' ? a.userIds : [];
  const pick = (kind: Assignee['kind']): Assignee => (kind === 'users' ? { kind, userIds: [] } : kind === 'departmentHead' ? { kind, departmentId: '' } : { kind });
  return (
    <>
      <TextInput label="Tên bước" value={n.name} maxLength={200} onChange={(e) => set({ name: e.target.value }, `name:${n.id}`)} />
      <SelectInput label="Ai làm" value={a.kind} onChange={(e) => set({ assignee: pick(e.target.value as Assignee['kind']), mode: 'any' })}>
        <option value="users">Người cụ thể</option><option value="manager">Quản lý trực tiếp của người tạo</option><option value="departmentHead">Trưởng một phòng ban</option>
        {n.type === 'work' && <option value="creator">Người tạo phiếu</option>}
      </SelectInput>
      {a.kind === 'users' && (
        <fieldset className="max-h-52 overflow-y-auto rounded-md border border-line px-3 py-1">
          <legend className="sr-only">Chọn người</legend>
          {org.users.filter((u) => u.status !== 'locked' || users.includes(u.id)).map((u) => <Check key={u.id} label={u.name} hint={u.status === 'pending' ? 'Chưa tham gia' : u.status === 'locked' ? 'Đã khóa, hãy bỏ chọn' : undefined} checked={users.includes(u.id)} onChange={(e) => set({ assignee: { kind: 'users', userIds: e.target.checked ? [...users, u.id] : users.filter((x) => x !== u.id) } })} />)}
        </fieldset>
      )}
      {a.kind === 'departmentHead' && <SelectInput label="Phòng ban" value={a.departmentId} onChange={(e) => set({ assignee: { kind: 'departmentHead', departmentId: e.target.value } })}><option value="">Chọn phòng ban</option>{org.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</SelectInput>}
      <div>
        <Check label="Có thời hạn" checked={!!n.due} onChange={(e) => set({ due: e.target.checked ? { amount: 1, unit: 'day' } : null })} />
        {n.due && <div className="grid grid-cols-2 gap-2"><input type="number" min={1} max={365} aria-label="Số thời gian" className="input" value={n.due.amount || ''} onChange={(e) => set({ due: { ...n.due!, amount: Number(e.target.value) } }, `due:${n.id}`)} /><select aria-label="Đơn vị" className="input" value={n.due.unit} onChange={(e) => set({ due: { ...n.due!, unit: e.target.value as 'day' } })}><option value="day">ngày làm việc</option><option value="hour">giờ làm việc</option></select></div>}
      </div>
      <FillList def={def} commit={commit} nodeId={n.id} />
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">Nút bấm</legend>
        {n.buttons.map((b) => (
          <div key={b.id} className="flex gap-1.5">
            <input aria-label="Tên nút" className="input min-w-0" value={b.label} maxLength={40} onChange={(e) => commit((d) => renameButton(d, n.id, b.id, e.target.value), `button:${b.id}`)} />
            <select aria-label={`Loại của nút ${b.label}`} className="input w-28 shrink-0 px-2" value={b.kind} onChange={(e) => commit((d) => setButtonKind(d, n.id, b.id, e.target.value as 'forward'))}><option value="forward">Đi tiếp</option><option value="return">Trả lại</option>{n.type === 'approve' && <option value="reject">Từ chối</option>}</select>
            <button type="button" aria-label={`Xóa nút ${b.label}`} disabled={n.buttons.length === 1} onClick={() => commit((d) => removeButton(d, n.id, b.id))} className="w-9 shrink-0 rounded-md text-lg text-muted hover:bg-desk disabled:opacity-30">×</button>
          </div>
        ))}
        {n.buttons.length < 6 && <Button small onClick={() => commit((d) => addButton(d, n.id))}>Thêm nút</Button>}
      </fieldset>
      {users.length > 1 && (
        <details open={n.mode === 'all'}>
          <summary className="font-medium">Nâng cao</summary>
          <div className="pt-3"><SelectInput label="Khi có nhiều người" value={n.mode} onChange={(e) => set({ mode: e.target.value as 'any' })}><option value="any">Một người bất kỳ xử lý là xong</option><option value="all">Tất cả phải xử lý</option></SelectInput></div>
        </details>
      )}
    </>
  );
}

function ConditionForm({ node: n, def, commit }: { node: ConditionNode; def: Definition; commit: Commit }) {
  const usable = def.fields.filter((f) => f.type === 'number' || f.type === 'money' || f.type === 'select' || (f.type === 'table' && f.columns?.some((c) => c.sum)));
  const set = (id: string, patch: Partial<ConditionNode['branches'][number]>, merge?: string) =>
    commit((d) => lockConditionFields(patchNode(d, n.id, { branches: n.branches.map((b) => (b.id === id ? { ...b, ...patch } : b)) })), merge);
  return (
    <>
      <TextInput label="Tên điều kiện" value={n.name} maxLength={200} onChange={(e) => commit((d) => patchNode(d, n.id, { name: e.target.value }), `name:${n.id}`)} />
      {usable.length === 0 && <p className="text-wait">Form chưa có trường số, tiền hoặc chọn một để so sánh.</p>}
      {n.branches.map((b, i) => {
        const f = def.fields.find((x) => x.id === b.fieldId);
        const select = f?.type === 'select';
        return (
          <fieldset key={b.id} className="space-y-2 rounded-md border border-line p-3">
            <legend className="px-1 text-sm font-medium">{n.branches.length > 1 ? `Nhánh ${i + 1}` : 'Đi nhánh này khi'}</legend>
            <select aria-label="Trường" className="input" value={b.fieldId} onChange={(e) => { const next = def.fields.find((x) => x.id === e.target.value); set(b.id, { fieldId: e.target.value, ...(next?.type === 'select' ? { op: '=', value: next.options?.[0] ?? '' } : { op: '>=', value: 0 }) }); }}><option value="">Chọn trường</option>{usable.map((x) => <option key={x.id} value={x.id}>{x.label}{x.type === 'table' ? ' (tổng)' : ''}</option>)}</select>
            {f && (
              <div className="grid grid-cols-[84px_minmax(0,1fr)] items-start gap-2">
                <select aria-label="So sánh" className="input px-2" value={b.op} onChange={(e) => set(b.id, { op: e.target.value as '=' })}>{(select ? (['=', '!='] as const) : (['>=', '>', '<', '<=', '=', '!='] as const)).map((o) => <option key={o} value={o}>{!select && o === '=' ? '=' : opText[o]}</option>)}</select>
                {select ? <select aria-label="Giá trị" className="input" value={String(b.value)} onChange={(e) => set(b.id, { value: e.target.value })}>{f.options?.map((o) => <option key={o}>{o}</option>)}</select>
                  : <div>{f.type === 'number' ? <NumberInput aria-label="Giá trị" value={Number(b.value)} onChange={(v) => set(b.id, { value: v ?? 0 }, `value:${b.id}`)} /> : <MoneyInput aria-label="Giá trị" value={Number(b.value)} onChange={(v) => set(b.id, { value: v ?? 0 }, `value:${b.id}`)} />}</div>}
              </div>
            )}
            {n.branches.length > 1 && <Button small tone="quiet" onClick={() => commit((d) => ({ ...patchNode(d, n.id, { branches: n.branches.filter((x) => x.id !== b.id) }), edges: d.edges.filter((e) => e.handle !== b.id) }))}>Xóa nhánh</Button>}
          </fieldset>
        );
      })}
      <Button small onClick={() => commit((d) => patchNode(d, n.id, { branches: [...n.branches, { id: newId(), fieldId: '', op: '>=', value: 0 }] }))}>Thêm nhánh</Button>
      <p className="text-sm text-muted">Các nhánh được xét từ trên xuống, phiếu đi theo nhánh đúng đầu tiên. Không nhánh nào đúng thì đi đường Còn lại.</p>
    </>
  );
}
