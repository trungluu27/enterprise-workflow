'use client';
import { managerOf, type Data, type StepButton } from '@ew/engine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, errorText, fieldErrors } from '@/lib/api';
import { useSession } from '@/lib/session';
import { savesSettled, trackSave } from '@/lib/pending';
import { fullTime, shortTime, waited } from '@/lib/time';
import type { FileInfo, HistoryItem, TicketDetail } from '@/lib/types';
import { DataView, FileLink, FilePicker, FormFields, uploadFile, useUploading } from './form';
import { Button, cx, Dialog, ErrorNote, LinkButton, Loading, PageHead, SelectInput, StatusTag, useToast } from './kit';
import { Due, ReasonDialog, useActionKey } from './tickets';

const FlowView = dynamic(() => import('./flow-view').then((m) => m.FlowView), { ssr: false, loading: () => <Loading /> });

export function TicketPage({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['ticket', id], queryFn: () => savesSettled(id).then(() => api<TicketDetail>('workflow', `/tickets/${id}`)), refetchInterval: 30_000, refetchOnMount: 'always' });
  useEffect(() => {
    if (q.data) document.title = q.data.code ? `${q.data.code} ${q.data.title}` : q.data.title;
  }, [q.data]);
  if (q.isLoading) return <Loading />;
  const gone = q.error instanceof ApiError && q.error.status === 404;
  // Đang xử lý thay mà người vắng làm trước thì không còn xem được phiếu, dù bản cũ vẫn còn trong bộ nhớ.
  if (!q.data || gone) {
    return <ErrorNote error={gone ? 'Không tìm thấy phiếu, hoặc bạn không còn được xem phiếu này. Nếu bạn đang xử lý thay, có thể người kia đã tự xử lý.' : q.error} action={!gone && <Button small onClick={() => q.refetch()}>Thử lại</Button>} />;
  }
  // Form nháp chép dữ liệu một lần lúc mở, nên phải chờ bản vừa tải chứ không dùng bản còn trong bộ nhớ.
  if (q.data.status === 'draft' && !q.isFetchedAfterMount) return q.error ? <ErrorNote error={q.error} /> : <Loading />;
  return q.data.status === 'draft' ? <DraftTicket key={id} t={q.data} /> : <SentTicket key={id} t={q.data} />;
}

const startId = (t: TicketDetail) => t.definition.nodes.find((n) => n.type === 'start')!.id;

/** Đưa người dùng tới trường lỗi đầu tiên. */
const focusField = (errors: Record<string, string>) => {
  const first = Object.keys(errors)[0];
  if (first) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-field="${CSS.escape(first)}"] :is(input,select,textarea)`)?.focus());
};

function DraftTicket({ t }: { t: TicketDetail }) {
  const { org } = useSession();
  const client = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const { key } = useActionKey();
  const [data, setData] = useState<Data>(t.data);
  const [files, setFiles] = useState<FileInfo[]>(t.files);
  const { uploading, onBusy } = useUploading();
  const [saved, setSaved] = useState(true);
  const done = useRef(false);
  const latest = useRef(data);
  latest.current = data;
  const stored = useRef(data);
  const submit = useMutation({
    mutationFn: () => api('workflow', `/tickets/${t.id}/submit`, { method: 'POST', body: { data }, key: key.current }),
    onSuccess: () => {
      done.current = true;
      toast('Đã gửi phiếu');
      client.invalidateQueries({ queryKey: ['home'] });
      client.invalidateQueries({ queryKey: ['ticket', t.id] });
    },
    onError: (e) => {
      if (e instanceof ApiError && (e.code === 'KEY_REUSED' || e.code === 'ALREADY_SENT')) {
        done.current = true;
        toast(errorText(e), 'bad');
        client.invalidateQueries({ queryKey: ['home'] });
        client.invalidateQueries({ queryKey: ['ticket', t.id] });
      }
      focusField(fieldErrors(e));
    },
  });
  // Tự lưu nháp sau khi ngừng gõ, và lưu nốt phần còn lại khi rời trang.
  const save = useCallback(async () => {
    const now = latest.current;
    if (done.current || now === stored.current) return;
    await trackSave(t.id, api('workflow', `/tickets/${t.id}/draft`, { method: 'PUT', body: { data: now } }));
    stored.current = now;
    if (latest.current === now) setSaved(true);
  }, [t.id]);
  useEffect(() => {
    if (data === stored.current) return;
    setSaved(false);
    const timer = setTimeout(() => save().catch(() => {}), 800);
    return () => clearTimeout(timer);
  }, [data, save]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => !done.current && latest.current !== stored.current && e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      save().catch(() => {});
    };
  }, [save]);
  const errors = fieldErrors(submit.error);
  return (
    <form className="mx-auto max-w-3xl" onSubmit={(e) => { e.preventDefault(); submit.mutate(); }} noValidate>
      <PageHead title={t.templateName} sub={saved ? 'Phiếu nháp, tự lưu khi bạn điền.' : 'Đang lưu nháp'} />
      <div className="sheet p-4 sm:p-6">
        <FormFields def={t.definition} nodeId={startId(t)} data={data} onChange={setData} errors={errors} users={org.users} files={files} onFile={(f) => setFiles((l) => [...l, f])} onBusy={onBusy} />
      </div>
      <ActionBar>
        {submit.error && <div className="w-full"><ErrorNote error={Object.keys(errors).length ? 'Còn thông tin cần sửa, xem các ô báo đỏ.' : submit.error} /></div>}
        <Button onClick={() => router.push('/')}>Để sau</Button>
        <Button type="submit" tone="primary" busy={submit.isPending} disabled={uploading}>Gửi phiếu</Button>
      </ActionBar>
    </form>
  );
}

const ActionBar = ({ children }: { children: React.ReactNode }) => (
  <div className="no-print sticky bottom-0 z-20 -mx-3 mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-paper px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:mx-0 sm:rounded-lg sm:border sm:px-4">{children}</div>
);

function SentTicket({ t }: { t: TicketDetail }) {
  const { org, me, name } = useSession();
  const client = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const { key, renew } = useActionKey();
  const task = t.myTask;
  const supplement = task?.kind === 'supplement';
  const node = t.definition.nodes.find((n) => n.id === task?.nodeId);
  const buttons: StepButton[] = !supplement && node && 'buttons' in node ? node.buttons : [];
  const fillAt = supplement ? startId(t) : (task?.nodeId ?? '');
  const fillable = t.definition.fields.filter((f) => f.fillAt.includes(fillAt));

  const [patch, setPatch] = useState<Data>({});
  const [files, setFiles] = useState<FileInfo[]>([]);
  const { uploading, onBusy } = useUploading();
  const [ask, setAsk] = useState<StepButton | null>(null);
  const [manage, setManage] = useState<'cancel' | 'withdraw' | 'reassign' | null>(null);
  const allFiles = useMemo(() => [...t.files, ...files.filter((f) => !t.files.some((x) => x.id === f.id))], [t.files, files]);

  const refresh = () => {
    renew();
    setAsk(null);
    setManage(null);
    for (const k of [['ticket', t.id], ['home'], ['stuck'], ['tickets']]) client.invalidateQueries({ queryKey: k });
  };
  const run = useMutation({
    mutationFn: (p: { path: string; body?: object; done: string }) => api('workflow', `/tickets/${t.id}/${p.path}`, { method: 'POST', body: p.body ?? {}, key: key.current }),
    onSuccess: (_, p) => { setPatch({}); toast(p.done); refresh(); },
    onError: (e) => {
      if (e instanceof ApiError && ['ALREADY_HANDLED', 'KEY_REUSED'].includes(e.code)) { setPatch({}); toast(errorText(e), 'bad'); refresh(); }
      if (Object.keys(fieldErrors(e)).length) { setAsk(null); focusField(fieldErrors(e)); }
    },
  });
  const copy = useMutation({
    mutationFn: () => api<{ id: string }>('workflow', `/tickets/${t.id}/copy`, { method: 'POST', body: {} }),
    onSuccess: ({ id }) => router.push(`/phieu/${id}`),
    onError: (e) => toast(errorText(e), 'bad'),
  });
  const errors = fieldErrors(run.error);
  const body = { taskId: task?.id, data: patch };
  const close = () => { setAsk(null); setManage(null); run.reset(); };

  return (
    <>
      <PageHead title={t.title} sub={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-medium text-ink">{t.code}</span><StatusTag status={t.status} /><span>{t.templateName}</span><span>{name(t.creatorId)} gửi {t.submittedAt && shortTime(t.submittedAt)}</span></span>}>
        {t.can.copy && <Button small busy={copy.isPending} onClick={() => copy.mutate()}>Tạo lại từ phiếu này</Button>}
        <LinkButton small href={`/phieu/${t.id}/in`}>In</LinkButton>
        {t.can.withdraw && <Button small onClick={() => setManage('withdraw')}>Thu hồi</Button>}
        {t.can.manage && t.status === 'running' && <Button small onClick={() => setManage('reassign')}>Đổi người xử lý</Button>}
        {t.can.manage && <Button small tone="danger" onClick={() => setManage('cancel')}>Hủy phiếu</Button>}
      </PageHead>

      {task && <ReturnNote t={t} />}
      {task?.onBehalfOf && <p className="mb-4 rounded-md bg-wait-soft px-3 py-2 text-wait">Bạn đang xử lý thay {name(task.onBehalfOf)} theo ủy quyền. Lịch sử sẽ ghi tên cả hai.</p>}
      <SignStrip t={t} />

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
        <div className="space-y-5">
          {task && fillable.length > 0 && (
            <section className="sheet border-pen p-4 sm:p-5" aria-label="Phần bạn cần điền">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2>{supplement ? 'Bổ sung thông tin' : `Bạn điền: ${task.name}`}</h2><Due at={task.dueAt} overdue={task.overdue} /></div>
              <FormFields def={t.definition} nodeId={fillAt} data={{ ...t.data, ...patch }} errors={errors} users={org.users} files={allFiles} onFile={(f) => setFiles((l) => [...l, f])} onBusy={onBusy}
                onChange={(next) => setPatch(Object.fromEntries(fillable.filter((f) => f.id in patch || next[f.id] !== t.data[f.id]).map((f) => [f.id, next[f.id] ?? null])))} />
            </section>
          )}
          <section className="sheet p-4 sm:p-5" aria-label="Thông tin phiếu"><h2 className="mb-3">Thông tin phiếu</h2><DataView def={t.definition} data={t.data} users={org.users} files={allFiles} /></section>
          <Diagram t={t} />
        </div>
        <div className="space-y-5"><Comments t={t} /><Timeline t={t} /></div>
      </div>

      {task && (
        <ActionBar>
          {run.error && !ask && !manage && <div className="w-full"><ErrorNote error={Object.keys(errors).length ? 'Còn thông tin cần sửa, xem các ô báo đỏ.' : run.error} /></div>}
          {supplement ? (
            <Button tone="primary" disabled={uploading} busy={run.isPending} onClick={() => run.mutate({ path: 'resubmit', body, done: 'Đã gửi lại phiếu' })}>Gửi lại</Button>
          ) : (
            [...buttons].reverse().map((b) => (
              <Button key={b.id} disabled={uploading || run.isPending} tone={b.kind === 'reject' ? 'danger' : b === buttons.find((x) => x.kind === 'forward') ? 'primary' : 'plain'} onClick={() => { run.reset(); setAsk(b); }}>{b.label}</Button>
            ))
          )}
        </ActionBar>
      )}

      {ask && (
        <ReasonDialog open title={`${ask.label} phiếu ${t.code}?`} confirm={ask.label} optional={ask.kind === 'forward'} danger={ask.kind === 'reject'} busy={run.isPending} error={run.error} onClose={close}
          onSubmit={(reason) => run.mutate({ path: 'act', body: { taskId: task?.id, buttonId: ask.id, reason, ...(ask.kind === 'forward' ? { data: patch } : {}) }, done: `${t.code}: ${ask.label}` })}>
          <p className="font-medium">{t.title}</p>
          {ask.kind !== 'forward' && Object.keys(patch).length > 0 && <p className="text-wait">Phần bạn vừa điền sẽ không được lưu khi {ask.label.toLowerCase()}.</p>}
        </ReasonDialog>
      )}
      {manage === 'cancel' && (
        <ReasonDialog open danger title={`Hủy phiếu ${t.code}`} confirm="Hủy phiếu" busy={run.isPending} error={run.error} onClose={close} onSubmit={(reason) => run.mutate({ path: 'cancel', body: { reason }, done: 'Đã hủy phiếu' })}>
          <p>Phiếu dừng lại và không mở lại được. Người tạo sẽ nhận thông báo.</p>
        </ReasonDialog>
      )}
      <Dialog open={manage === 'withdraw'} onClose={close} title={`Thu hồi phiếu ${t.code}?`}>
        <p className="mb-4">Phiếu sẽ bị hủy. Bạn có thể tạo lại từ phiếu này để sửa và gửi phiếu mới.</p>
        <ErrorNote error={run.error} />
        <div className="mt-4 flex justify-end gap-2"><Button onClick={close}>Đóng</Button><Button tone="danger" busy={run.isPending} onClick={() => run.mutate({ path: 'withdraw', done: 'Đã thu hồi phiếu' })}>Thu hồi</Button></div>
      </Dialog>
      {manage === 'reassign' && <Reassign t={t} busy={run.isPending} error={run.error} onClose={close} onSubmit={(from, to) => run.mutate({ path: 'reassign', body: { from, to }, done: 'Đã đổi người xử lý' })} />}
      <p className="sr-only">Người xem: {me.name}</p>
    </>
  );
}

const ReturnNote = ({ t }: { t: TicketDetail }) => {
  const { name } = useSession();
  // Chỉ hiện khi lần xử lý gần nhất là trả lại, tức là việc đang mở chính là để sửa theo lý do này.
  const last = t.history.findLast((h) => ['acted', 'resubmitted', 'returned'].includes(h.type));
  return last?.type === 'returned' ? <p className="mb-4 rounded-md bg-wait-soft px-3 py-2"><span className="font-medium">{name(last.userId)} trả lại ở bước {last.nodeName}:</span> {last.reason}</p> : null;
};

/** Dải ô ký: mỗi ô là một lần xử lý theo đúng thứ tự, ô cuối cho biết đang tới lượt ai. */
function SignStrip({ t }: { t: TicketDetail }) {
  const { name } = useSession();
  const boxes = t.history.filter((h) => ['submitted', 'resubmitted', 'acted', 'returned', 'rejected'].includes(h.type));
  const tone = (h: HistoryItem) => (h.type === 'returned' ? 'return' : h.type === 'rejected' ? 'reject' : 'done');
  const label = (h: HistoryItem) => (h.type === 'submitted' ? 'Gửi phiếu' : h.type === 'resubmitted' ? 'Gửi lại' : h.button);
  const hidden = Math.max(0, boxes.length - 11);
  const ending = { completed: 'Hoàn thành', rejected: 'Từ chối', cancelled: 'Đã hủy' }[t.status as string];
  return (
    <section aria-label="Các bước đã qua">
      {hidden > 0 && <p className="mb-2 text-sm text-muted">{hidden} lần xử lý trước đó nằm trong phần Lịch sử.</p>}
      <ol className="sign-strip">
        {boxes.slice(hidden).map((h) => (
          <li key={h.id} className="sign-box">
            <span className="font-medium">{h.nodeName ?? 'Người lập phiếu'}</span>
            <span className="text-sm text-muted">{shortTime(h.at)}</span>
            <span className="sign-mark" data-tone={tone(h)}>{label(h)}</span>
            <span className="break-words">{name(h.userId)}{typeof h.details?.onBehalfOf === 'string' && ` (thay ${name(h.details.onBehalfOf)})`}</span>
          </li>
        ))}
        {t.tasks.map((k) => (
          <li key={k.id} className="sign-box" data-tone="turn" aria-current="step">
            <span className="font-medium">{k.kind === 'supplement' ? 'Chờ bổ sung' : k.name}</span>
            <span className="text-sm text-muted">Chờ {waited(k.openedAt)}</span>
            <span className={cx('sign-mark', k.overdue && 'text-stamp')}>{k.overdue ? 'Quá hạn' : 'Tới lượt'}</span>
            <span className="break-words">{name(k.userId)}</span>
          </li>
        ))}
        {ending && t.finishedAt && (
          <li className="sign-box"><span className="font-medium">Kết thúc</span><span className="text-sm text-muted">{shortTime(t.finishedAt)}</span><span className="sign-mark" data-tone={t.status === 'completed' ? 'done' : 'reject'}>{ending}</span></li>
        )}
      </ol>
    </section>
  );
}

function Diagram({ t }: { t: TicketDetail }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(window.matchMedia('(min-width: 1024px)').matches), []);
  const passed = useMemo(() => [...new Set(t.history.flatMap((h) => (h.nodeId && ['acted', 'branch', 'step_kept'].includes(h.type) ? [h.nodeId] : [])))], [t.history]);
  return (
    <section className="sheet no-print" aria-label="Sơ đồ">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-4 py-3 text-left sm:px-5"><h2>Sơ đồ</h2><span className="text-pen">{open ? 'Ẩn' : 'Xem'}</span></button>
      {open && <div className="h-96 border-t border-line"><FlowView def={t.definition} current={t.nodeId} passed={passed} /></div>}
    </section>
  );
}

function Comments({ t }: { t: TicketDetail }) {
  const { org, me, name } = useSession();
  const client = useQueryClient();
  const { key, renew } = useActionKey();
  const [text, setText] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [files, setFiles] = useState<FileInfo[]>([]);
  const { uploading, onBusy } = useUploading();
  const box = useRef<HTMLTextAreaElement>(null);
  const query = /(?:^|\s)@([^\s@]*(?: [^\s@]*){0,3})$/.exec(text)?.[1];
  const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
  const found = query === undefined ? [] : org.users.filter((u) => u.id !== me.id && u.status !== 'locked' && !mentions.includes(u.id) && plain(u.name).includes(plain(query))).slice(0, 6);
  const send = useMutation({
    mutationFn: () => api('workflow', `/tickets/${t.id}/comments`, { method: 'POST', key: key.current, body: { body: text, fileIds: files.map((f) => f.id), mentions: mentions.filter((id) => text.includes(`@${org.users.find((u) => u.id === id)?.name}`)) } }),
    onSuccess: () => { renew(); setText(''); setMentions([]); setFiles([]); client.invalidateQueries({ queryKey: ['ticket', t.id] }); },
    // Bình luận trước đã tới máy chủ dù mất phản hồi: tải lại để thấy, giữ nguyên chữ đang gõ.
    onError: (e) => { if (e instanceof ApiError && e.code === 'KEY_REUSED') { renew(); client.invalidateQueries({ queryKey: ['ticket', t.id] }); } },
  });
  return (
    <section className="sheet no-print p-4 sm:p-5" aria-label="Bình luận">
      <h2 className="mb-3">Bình luận</h2>
      <ul className="mb-4 space-y-4 empty:hidden">
        {t.comments.map((c) => (
          <li key={c.id}>
            <p className="text-sm text-muted"><span className="font-medium text-ink">{name(c.userId)}</span> {shortTime(c.createdAt)}</p>
            <p className="break-words whitespace-pre-wrap">{c.body}</p>
            <div className="mt-1 flex flex-wrap gap-2 empty:hidden">{c.fileIds.map((id) => { const f = t.files.find((x) => x.id === id); return f && <FileLink key={id} file={f} />; })}</div>
          </li>
        ))}
      </ul>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send.mutate(); }}>
        <textarea ref={box} className="input" rows={2} maxLength={5000} aria-label="Viết bình luận" placeholder="Viết bình luận, gõ @ để nhắc người" value={text} onChange={(e) => setText(e.target.value)} />
        {found.length > 0 && (
          <ul className="rounded-md border border-line" aria-label="Chọn người để nhắc">
            {found.map((u) => <li key={u.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-pen-soft" onClick={() => { setText(text.slice(0, text.length - query!.length) + `${u.name} `); setMentions([...mentions, u.id]); box.current?.focus(); }}>{u.name}</button></li>)}
          </ul>
        )}
        {mentions.length > 0 && <p className="text-sm text-muted">Người được nhắc sẽ xem được phiếu này.</p>}
        <FilePicker files={files} onAdd={(f) => setFiles((l) => [...l, f])} onRemove={(id) => setFiles((l) => l.filter((f) => f.id !== id))} upload={uploadFile} onBusy={onBusy} aria-label="Đính kèm vào bình luận" />
        <ErrorNote error={send.error} />
        <div className="text-right"><Button type="submit" small tone="primary" busy={send.isPending} disabled={!text.trim() || uploading}>Gửi bình luận</Button></div>
      </form>
    </section>
  );
}

export function describe(h: HistoryItem, name: (id: string | null | undefined) => string, t: TicketDetail): string {
  const d = h.details ?? {};
  const who = name(h.userId) + (typeof d.onBehalfOf === 'string' ? ` (thay ${name(d.onBehalfOf)})` : '');
  const people = ((d.userIds as string[]) ?? []).map(name).join(', ');
  switch (h.type) {
    case 'submitted': return `${who} gửi phiếu`;
    case 'resubmitted': return `${who} gửi lại phiếu`;
    case 'acted': return `${who} bấm "${h.button}" ở bước ${h.nodeName}`;
    case 'returned': return `${who} bấm "${h.button}" ở bước ${h.nodeName}`;
    case 'rejected': return `${who} từ chối ở bước ${h.nodeName}`;
    case 'completed': return 'Phiếu hoàn thành';
    case 'withdrawn': return `${who} thu hồi phiếu`;
    case 'cancelled': return `${who} hủy phiếu`;
    case 'reassigned': return d.locked ? `Bước ${h.nodeName}: chuyển từ ${name(d.from as string)} sang ${name(d.to as string)} do tài khoản bị khóa` : `${who} đổi người xử lý bước ${h.nodeName} từ ${name(d.from as string)} sang ${name(d.to as string)}`;
    case 'step_opened': return `Tới bước ${h.nodeName}, giao cho ${people}`;
    case 'step_kept': return `Giữ kết quả bước ${h.nodeName} vì thông tin quan trọng không đổi`;
    case 'step_redo': return `Bước ${h.nodeName} phải làm lại vì đã đổi ${((d.fields as string[]) ?? []).join(', ')}`;
    case 'replaced': return `Bước ${h.nodeName}: ${{ creator_is_approver: 'người tạo không thể tự duyệt', vacant: 'vị trí đang trống', locked: 'tài khoản bị khóa' }[d.reason as string] ?? 'thay người'}, chuyển cho ${people}`;
    case 'branch': {
      const n = t.definition.nodes.find((x) => x.id === h.nodeId);
      const b = n?.type === 'condition' ? n.branches.find((x) => x.id === d.branch) : undefined;
      const f = t.definition.fields.find((x) => x.id === b?.fieldId);
      return b && f ? `${h.nodeName}: đúng, ${f.label} ${b.op === '!=' ? 'khác' : b.op.replace('>=', '≥').replace('<=', '≤')} ${typeof b.value === 'number' ? b.value.toLocaleString('vi-VN') : b.value}` : `${h.nodeName}: đi theo nhánh còn lại`;
    }
    default: return h.type;
  }
}

function Timeline({ t }: { t: TicketDetail }) {
  const { name } = useSession();
  const [all, setAll] = useState(false);
  const items = [...t.history].reverse();
  return (
    <section className="sheet p-4 sm:p-5" aria-label="Lịch sử">
      <h2 className="mb-3">Lịch sử</h2>
      <ol className="space-y-3 border-l-2 border-line pl-4">
        {(all ? items : items.slice(0, 8)).map((h) => (
          <li key={h.id}><p className="break-words">{describe(h, name, t)}</p>{h.reason && <p className="break-words whitespace-pre-wrap text-wait">{h.reason}</p>}<p className="text-sm text-muted">{fullTime(h.at)}</p></li>
        ))}
      </ol>
      {!all && items.length > 8 && <Button tone="quiet" small className="mt-3" onClick={() => setAll(true)}>Xem cả {items.length} dòng</Button>}
    </section>
  );
}

function Reassign({ t, busy, error, onClose, onSubmit }: { t: TicketDetail; busy: boolean; error: unknown; onClose: () => void; onSubmit: (from: string, to: string) => void }) {
  const { org, name } = useSession();
  const [from, setFrom] = useState(t.tasks[0]?.userId ?? '');
  const [to, setTo] = useState('');
  const approve = t.tasks[0]?.kind === 'approve';
  const boss = managerOf({ org: { ...org, substitutes: {} }, creatorId: t.creatorId, ownerId: t.ownerId }, t.creatorId);
  const options = org.users.filter((u) => u.status !== 'locked' && !t.tasks.some((k) => k.userId === u.id) && !(approve && u.id === t.creatorId));
  return (
    <Dialog open onClose={onClose} title="Đổi người xử lý">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); onSubmit(from, to); }}>
        <SelectInput label="Đang chờ" value={from} onChange={(e) => setFrom(e.target.value)}>{t.tasks.map((k) => <option key={k.id} value={k.userId}>{name(k.userId)}</option>)}</SelectInput>
        <SelectInput label="Chuyển cho" required value={to} onChange={(e) => setTo(e.target.value)} hint="Thời hạn của bước tính lại từ đầu.">
          <option value="">Chọn người</option>{options.map((u) => <option key={u.id} value={u.id}>{u.name}{u.id === boss ? ' (quản lý của người tạo)' : ''}{u.status === 'pending' ? ' (chưa tham gia)' : ''}</option>)}
        </SelectInput>
        <ErrorNote error={error} />
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Đóng</Button><Button type="submit" tone="primary" disabled={!to} busy={busy}>Đổi người</Button></div>
      </form>
    </Dialog>
  );
}
