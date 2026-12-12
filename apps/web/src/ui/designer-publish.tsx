'use client';
import { act, EngineError, START, start, type Action, type Context, type Data, type Definition, type Issue, type Result, type StepButton } from '@ew/engine';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type RefObject } from 'react';
import { api, ApiError, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { fullTime } from '@/lib/time';
import type { FileInfo, TemplateDetail, TemplateInfo, TicketDetail } from '@/lib/types';
import { isStep } from '@/lib/edit';
import { FlowView } from './flow-view';
import { FormFields } from './form';
import { Button, Check, Dialog, ErrorNote, SelectInput, TextArea, TextInput, useToast } from './kit';
import { describe } from './ticket-detail';

interface Props {
  t: TemplateDetail;
  def: Definition;
  issues: Issue[];
  onIssue: (i: Issue) => void;
  save: () => Promise<void>;
  revision: RefObject<number>;
}

export function PublishTab({ t, def, issues, onIssue, save, revision }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const { name } = useSession();
  const [warnings, setWarnings] = useState<string[]>([]);
  const refresh = () => {
    for (const k of [['template', t.id], ['templates'], ['startable']]) client.invalidateQueries({ queryKey: k });
  };
  const publish = useMutation({
    mutationFn: async () => {
      await save();
      return api<{ version: number; warnings: string[] }>('workflow', `/templates/${t.id}/publish`, { method: 'POST', body: { revision: revision.current } });
    },
    onSuccess: (r) => { toast(`Đã phát hành phiên bản ${r.version}`); setWarnings(r.warnings); refresh(); },
  });
  const status = useMutation({ mutationFn: (path: 'pause' | 'resume') => api('workflow', `/templates/${t.id}/${path}`, { method: 'POST', body: {} }), onSuccess: (_, p) => { toast(p === 'pause' ? 'Đã tạm dừng' : 'Đã mở lại'); refresh(); }, onError: (e) => toast(errorText(e), 'bad') });
  const serverIssues = publish.error instanceof ApiError && Array.isArray(publish.error.details) ? (publish.error.details as Issue[]) : [];
  const shown = issues.length ? issues : serverIssues;
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      {issues.length ? <section className="sheet p-5"><h2>Chạy thử</h2><p className="mt-1 text-muted">Sửa hết lỗi rồi bạn có thể chạy thử ở đây, không tạo phiếu thật.</p></section> : <DryRun key={JSON.stringify(def).length} def={def} ownerId={t.ownerId} />}
      <div className="space-y-5">
        <section className="sheet space-y-4 p-5">
          <h2>Phát hành</h2>
          {shown.length > 0 && (
            <div><p className="mb-2 text-stamp">Còn {shown.length} lỗi cần sửa:</p><ul className="max-h-72 space-y-1 overflow-y-auto">{shown.map((i) => <li key={i.code + i.message}><button type="button" className="w-full rounded-md px-2 py-1.5 text-left hover:bg-stamp-soft" onClick={() => onIssue(i)}>{i.message}</button></li>)}</ul></div>
          )}
          {!serverIssues.length && <ErrorNote error={publish.error} />}
          {warnings.length > 0 && <ul className="space-y-1 rounded-md bg-wait-soft px-3 py-2 text-wait">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          <p className="text-muted">{t.published ? (t.hasChanges ? 'Có thay đổi chưa phát hành. Phiếu đang chạy vẫn giữ phiên bản cũ.' : 'Bản đang dùng là bản mới nhất.') : 'Phát hành xong, mọi người tạo được phiếu theo quy trình này.'}</p>
          <div className="flex flex-wrap gap-2">
            <Button tone="primary" disabled={issues.length > 0 || (t.published && !t.hasChanges)} busy={publish.isPending} onClick={() => publish.mutate()}>Phát hành</Button>
            {t.status === 'active' && <Button busy={status.isPending} onClick={() => status.mutate('pause')}>Tạm dừng</Button>}
            {t.status === 'paused' && <Button busy={status.isPending} onClick={() => status.mutate('resume')}>Mở lại</Button>}
          </div>
          {t.versions.length > 0 && <details><summary className="font-medium">Các phiên bản</summary><ul className="mt-2 space-y-1 text-sm text-muted">{t.versions.map((v) => <li key={v.number}>Phiên bản {v.number}, {name(v.publishedBy)} phát hành {fullTime(v.publishedAt)}</li>)}</ul></details>}
        </section>
        <Settings t={t} onSaved={refresh} />
      </div>
    </div>
  );
}

function Settings({ t, onSaved }: { t: TemplateDetail; onSaved: () => void }) {
  const { org } = useSession();
  const toast = useToast();
  const [departments, setDepartments] = useState<string[] | null>(t.departmentIds && t.departmentIds.filter((id) => org.departments.some((d) => d.id === id)));
  const save = useMutation({
    mutationFn: (body: object) => api<TemplateInfo>('workflow', `/templates/${t.id}`, { method: 'PATCH', body }),
    onSuccess: () => { toast('Đã lưu thông tin chung'); onSaved(); },
  });
  return (
    <form className="sheet space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); save.mutate({ name: f.name, description: f.description, ownerId: f.ownerId, departmentIds: departments, ...(t.published ? {} : { code: f.code }) }); }}>
      <h2>Thông tin chung</h2>
      <ErrorNote error={save.error} />
      <TextInput name="name" label="Tên quy trình" required defaultValue={t.name} maxLength={200} />
      <TextInput name="code" label="Mã" required defaultValue={t.code} maxLength={8} disabled={t.published} hint={t.published ? 'Không đổi được sau khi phát hành.' : `Mã phiếu sẽ có dạng ${t.code}-${new Date().getFullYear()}-0001.`} />
      <TextArea name="description" label="Mô tả" defaultValue={t.description} maxLength={1000} rows={2} hint="Giúp mọi người chọn đúng loại phiếu." />
      <SelectInput name="ownerId" label="Người phụ trách" defaultValue={t.ownerId} hint="Xem mọi phiếu, đổi người xử lý và nhận cảnh báo quá hạn.">{org.users.filter((u) => (u.role !== 'member' && u.status === 'active') || u.id === t.ownerId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</SelectInput>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Ai được tạo phiếu</legend>
        <Check type="radio" name="who" label="Mọi người" checked={departments === null} onChange={() => setDepartments(null)} />
        <Check type="radio" name="who" label="Một số phòng ban" checked={departments !== null} disabled={!org.departments.length} onChange={() => setDepartments([])} />
        {departments && <div className="ml-7">{org.departments.map((d) => <Check key={d.id} label={d.name} checked={departments.includes(d.id)} onChange={(e) => setDepartments(e.target.checked ? [...departments, d.id] : departments.filter((x) => x !== d.id))} />)}</div>}
      </fieldset>
      <Button type="submit" busy={save.isPending} disabled={departments?.length === 0}>Lưu thông tin chung</Button>
    </form>
  );
}

/** Chạy quy trình ngay trên trình duyệt bằng chính engine của máy chủ. Không có dữ liệu nào được lưu. */
function DryRun({ def, ownerId }: { def: Definition; ownerId: string }) {
  const { org, me } = useSession();
  const [creatorId, setCreator] = useState(me.id);
  const [data, setData] = useState<Data>({});
  const [files, setFiles] = useState<FileInfo[]>([]);
  const [run, setRun] = useState<{ last: Result; log: Result['history'] } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [ask, setAsk] = useState<{ button: StepButton; userId: string } | null>(null);
  const [reason, setReason] = useState('');
  const ctx: Context = { org: { ...org, substitutes: {} }, creatorId, ownerId };
  const person = (id: string | null | undefined) => org.users.find((u) => u.id === id)?.name ?? 'Hệ thống';
  const attempt = (fn: () => Result) => {
    try {
      const last = fn();
      setRun((r) => ({ last, log: [...(r?.log ?? []), ...last.history] }));
      setData(last.state.data);
      setError(null);
      setAsk(null);
      setReason('');
    } catch (e) {
      if (!(e instanceof EngineError)) throw e;
      setError(e);
    }
  };
  const state = run?.last.state;
  const send = (a: Action) => attempt(() => act(def, state!, a, ctx));
  const node = def.nodes.find((n) => n.id === state?.nodeId);
  const here = !state ? START : state.status === 'needs_info' ? START : (state.nodeId ?? '');
  const patch = () => Object.fromEntries(def.fields.filter((f) => f.fillAt.includes(here)).map((f) => [f.id, data[f.id] ?? null]));
  const waiting = state?.slots.filter((s) => s.status === 'open') ?? [];
  const passed = useMemo(() => [...new Set((run?.log ?? []).flatMap((h) => (h.nodeId && ['acted', 'branch', 'step_kept'].includes(h.type) ? [h.nodeId] : [])))], [run]);
  const reset = () => { setRun(null); setError(null); setData({}); };
  const errors = error instanceof EngineError ? error.fields : undefined;
  const form = (
    <FormFields def={def} nodeId={here} data={data} onChange={setData} errors={errors} users={org.users} files={files} onFile={(f) => setFiles((l) => [...l, f])}
      upload={async (f) => ({ id: crypto.randomUUID(), name: f.name, mime: f.type, size: f.size })} />
  );
  const fillsHere = def.fields.some((f) => f.fillAt.includes(here));
  return (
    <section className="sheet space-y-4 p-5" aria-label="Chạy thử">
      <div className="flex items-start justify-between gap-3"><div><h2>Chạy thử</h2><p className="text-muted">Bấm như thật để xem phiếu đi đâu và ai nhận. Không tạo phiếu, không gửi thông báo.</p></div>{run && <Button small onClick={reset}>Làm lại từ đầu</Button>}</div>
      <div className="h-72 overflow-hidden rounded-md border border-line"><FlowView def={def} current={state ? state.nodeId : START} passed={passed} /></div>
      <ErrorNote error={error && !ask ? errorText(error) : null} />
      {!state && (
        <div className="space-y-4">
          <SelectInput label="Người tạo phiếu" value={creatorId} onChange={(e) => setCreator(e.target.value)}>{org.users.filter((u) => u.status !== 'locked').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</SelectInput>
          {form}
          <Button tone="primary" onClick={() => attempt(() => start(def, patch(), ctx))}>Gửi thử</Button>
        </div>
      )}
      {state?.status === 'needs_info' && <div className="space-y-4"><p className="font-medium">{person(waiting[0]?.userId)} cần bổ sung</p>{form}<Button tone="primary" onClick={() => send({ type: 'resubmit', userId: waiting[0]!.userId, data: patch() })}>Gửi lại</Button></div>}
      {state?.status === 'running' && isStep(node) && (
        <div className="space-y-4">
          <p><span className="font-medium">{node.name}</span>, đang chờ {waiting.map((s) => person(s.userId)).join(', ')}</p>
          {fillsHere && form}
          {waiting.map((s) => (
            <div key={s.userId} className="flex flex-wrap items-center gap-2">
              {waiting.length > 1 && <span className="w-full text-sm text-muted">{person(s.userId)} bấm:</span>}
              {node.buttons.map((b) => <Button key={b.id} tone={b.kind === 'forward' ? 'primary' : b.kind === 'reject' ? 'danger' : 'plain'} onClick={() => (b.kind === 'forward' ? send({ type: 'button', userId: s.userId, buttonId: b.id, data: patch() }) : (setError(null), setAsk({ button: b, userId: s.userId })))}>{b.label}</Button>)}
            </div>
          ))}
        </div>
      )}
      {state && !['running', 'needs_info'].includes(state.status) && <p className="rounded-md bg-done-soft px-3 py-2 font-medium text-done">Phiếu thử đã kết thúc: {state.status === 'completed' ? 'hoàn thành' : 'bị từ chối'}.</p>}
      {run && <ol className="space-y-1 border-l-2 border-line pl-4 text-sm">{run.log.map((h, i) => <li key={i}>{describe({ ...h, id: i, at: '', userId: h.userId ?? null, nodeId: h.nodeId ?? null, nodeName: h.nodeName ?? null, button: h.button ?? null, reason: h.reason ?? null, details: h.details ?? null }, person, { definition: def } as TicketDetail)}</li>)}</ol>}
      <Dialog open={!!ask} onClose={() => setAsk(null)} title={ask?.button.label ?? ''}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send({ type: 'button', userId: ask!.userId, buttonId: ask!.button.id, reason }); }}>
          <TextArea label="Lý do" required autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex justify-end gap-2"><Button onClick={() => setAsk(null)}>Đóng</Button><Button type="submit" tone="primary" disabled={!reason.trim()}>{ask?.button.label}</Button></div>
        </form>
      </Dialog>
    </section>
  );
}
