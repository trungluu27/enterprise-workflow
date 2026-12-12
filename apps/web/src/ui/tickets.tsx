'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { api, ApiError, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import { dueText, fullTime, shortTime, waited } from '@/lib/time';
import type { Home, HomeTask, TemplateInfo, TicketListItem } from '@/lib/types';
import { formatDate } from '@ew/engine';
import { periodTitle } from './work-reports';
import { Button, cx, Dialog, Empty, ErrorNote, LinkButton, Loading, PageHead, StatusTag, statusText, Tag, TextArea, useToast } from './kit';

/** Mã chống trùng giữ nguyên khi người dùng bấm lại sau lỗi mạng, đổi mới sau khi thành công. */
export function useActionKey() {
  const key = useRef(crypto.randomUUID());
  return { key, renew: () => void (key.current = crypto.randomUUID()) };
}

export function ReasonDialog({ open, title, confirm, danger, optional, busy, error, onClose, onSubmit, children }: { open: boolean; title: string; confirm: string; danger?: boolean; optional?: boolean; busy: boolean; error?: unknown; onClose: () => void; onSubmit: (reason: string) => void; children?: React.ReactNode }) {
  const [reason, setReason] = useState('');
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <form onSubmit={(e) => { e.preventDefault(); onSubmit(reason); }} className="space-y-4">
        {children}
        <ErrorNote error={error} />
        <TextArea label={optional ? 'Ý kiến (không bắt buộc)' : 'Lý do'} required={!optional} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} autoFocus />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Đóng</Button>
          <Button type="submit" tone={danger ? 'danger' : 'primary'} busy={busy} disabled={!optional && !reason.trim()}>{confirm}</Button>
        </div>
      </form>
    </Dialog>
  );
}

export const Due = ({ at, overdue }: { at: string | null; overdue: boolean }) =>
  at ? <Tag className={overdue ? 'bg-stamp-soft text-stamp' : 'bg-desk text-muted'}>{dueText(at)}</Tag> : null;

function TaskCard({ task }: { task: HomeTask }) {
  const { name } = useSession();
  const toast = useToast();
  const client = useQueryClient();
  const router = useRouter();
  const [ask, setAsk] = useState<'forward' | 'return' | null>(null);
  const { key, renew } = useActionKey();
  const forward = task.buttons.find((b) => b.kind === 'forward');
  const back = task.buttons.find((b) => b.kind === 'return');
  const act = useMutation({
    mutationFn: (p: { buttonId: string; reason: string }) => api('workflow', `/tickets/${task.ticketId}/act`, { method: 'POST', body: { taskId: task.id, ...p }, key: key.current }),
    onSuccess: (_, p) => {
      renew();
      setAsk(null);
      toast(`${task.code}: ${task.buttons.find((b) => b.id === p.buttonId)?.label}`);
      client.invalidateQueries({ queryKey: ['home'] });
    },
    onError: (e) => {
      if (!(e instanceof ApiError) || e.status !== 409) return; // gồm cả KEY_REUSED
      renew();
      setAsk(null);
      toast(errorText(e), 'bad');
      client.invalidateQueries({ queryKey: ['home'] });
    },
  });
  const href = `/phieu/${task.ticketId}`;
  return (
    <li className={cx('sheet overflow-hidden', task.overdue && 'border-stamp/50')}>
      <Link href={href} className="block px-4 pt-3 pb-2 hover:bg-desk/50">
        <span className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"><span>{task.code}</span><Due at={task.dueAt} overdue={task.overdue} /></span>
        <span className="mt-1 block font-semibold break-words">{task.title}</span>
        <span className="block text-muted">{task.kind === 'supplement' ? 'Cần bạn bổ sung thông tin' : `Chờ bạn: ${task.name}`}{task.onBehalfOf && <span className="font-medium text-wait"> thay {name(task.onBehalfOf)}</span>}</span>
      </Link>
      <div className="flex flex-wrap gap-2 px-4 pt-1 pb-4">
        {task.needsInput || !forward ? (
          <LinkButton href={href} tone="primary" className="flex-1 sm:flex-none">{task.kind === 'supplement' ? 'Bổ sung' : (forward?.label ?? 'Xem')}</LinkButton>
        ) : (
          <Button tone="primary" className="flex-1 sm:flex-none" onClick={() => setAsk('forward')}>{forward.label}</Button>
        )}
        {back && <Button onClick={() => setAsk('return')}>{back.label}</Button>}
        <Button tone="quiet" onClick={() => router.push(href)}>Xem</Button>
      </div>
      {ask && (
        <ReasonDialog
          open title={ask === 'forward' ? `${forward!.label} phiếu ${task.code}?` : `${back!.label} phiếu ${task.code}`} confirm={ask === 'forward' ? forward!.label : back!.label}
          optional={ask === 'forward'} busy={act.isPending} error={act.error}
          onClose={() => { setAsk(null); act.reset(); }}
          onSubmit={(reason) => act.mutate({ buttonId: (ask === 'forward' ? forward! : back!).id, reason })}
        >
          <div className="rounded-md bg-desk px-4 py-3">
            <p className="font-medium">{task.title}</p>
            {task.amount && <p className="mt-1 text-xl font-semibold tabular-nums">{task.amount} đ</p>}
          </div>
        </ReasonDialog>
      )}
    </li>
  );
}

export function HomePage() {
  const { name, me } = useSession();
  const [tab, setTab] = useState<'tasks' | 'tickets'>('tasks');
  const q = useQuery({ queryKey: ['home'], queryFn: () => api<Home>('workflow', '/home'), refetchInterval: 30_000 });
  if (q.isLoading) return <Loading />;
  if (!q.data) return <ErrorNote error={q.error} action={<Button small onClick={() => q.refetch()}>Thử lại</Button>} />;
  const { tasks, tickets, reports, delegation } = q.data;
  const head = (id: typeof tab, label: string) => (
    <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cx('flex-1 rounded-md py-2 font-medium', tab === id ? 'bg-paper text-ink shadow-sm' : 'text-muted')}>{label}</button>
  );
  return (
    <>
      <h1 className="sr-only">Trang chủ</h1>
      {delegation && <p className="mb-4 rounded-md bg-wait-soft px-4 py-2.5 text-wait">Bạn đang ủy quyền cho {name(delegation.delegateId)} đến hết {formatDate(delegation.endsOn)}. <Link href="/tai-khoan" className="font-medium underline">Xem hoặc hủy</Link></p>}
      {reports.length > 0 && (
        <ul className="sheet mb-4 divide-y divide-line" aria-label="Báo cáo cần nộp">
          {reports.map((r) => {
            const late = new Date(r.dueAt) < new Date();
            return <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"><span><span className="font-semibold">{periodTitle(r)}</span> <span className={late ? 'text-stamp' : 'text-muted'}>{late ? 'đã quá hạn nộp' : `nộp trước ${shortTime(r.dueAt)}`}</span></span><LinkButton small href={`/bao-cao/${r.id}`}>Viết báo cáo</LinkButton></li>;
          })}
        </ul>
      )}
      <div role="tablist" className="mb-4 flex rounded-lg bg-line/60 p-1 lg:hidden">{head('tasks', `Việc của tôi (${tasks.length})`)}{head('tickets', 'Phiếu tôi tạo')}</div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section className={cx(tab !== 'tasks' && 'hidden lg:block')} aria-label="Việc của tôi">
          <h2 className="mb-3 hidden lg:block">Việc của tôi ({tasks.length})</h2>
          {tasks.length ? <ul className="space-y-3">{tasks.map((t) => <TaskCard key={t.id} task={t} />)}</ul> : (
            <Empty title="Không có việc nào chờ bạn">Khi có phiếu tới lượt bạn, phiếu sẽ hiện ở đây.</Empty>
          )}
        </section>
        <section className={cx(tab !== 'tickets' && 'hidden lg:block')} aria-label="Phiếu tôi tạo">
          <h2 className="mb-3 hidden lg:block">Phiếu tôi tạo</h2>
          {tickets.length ? (
            <ul className="sheet divide-y divide-line">
              {tickets.map((t) => (
                <li key={t.id}>
                  <Link href={t.status === 'draft' ? `/phieu/${t.id}` : `/phieu/${t.id}`} className="block px-4 py-3 hover:bg-desk/50">
                    <span className="flex items-center justify-between gap-2 text-sm text-muted"><span>{t.code ?? t.templateName}</span><StatusTag status={t.status} /></span>
                    <span className="block font-medium break-words">{t.title}</span>
                    {t.status === 'running' && t.since && <span className="text-sm text-muted">Chờ {t.waiting.map(name).join(', ')} đã {waited(t.since)}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="Bạn chưa tạo phiếu nào">{me.role === 'admin' ? <>Chưa có quy trình? <Link className="link" href="/quy-trinh/moi">Tạo từ mẫu có sẵn</Link>.</> : <Link className="link" href="/phieu/moi">Tạo phiếu đầu tiên</Link>}</Empty>
          )}
        </section>
      </div>
    </>
  );
}

export function NewTicketPage() {
  const router = useRouter();
  const { me } = useSession();
  const { key } = useActionKey();
  const q = useQuery({ queryKey: ['startable'], queryFn: () => api<TemplateInfo[]>('workflow', '/templates/startable') });
  const start = useMutation({
    mutationFn: (templateId: string) => api<{ id: string }>('workflow', '/tickets', { method: 'POST', body: { templateId }, key: `${key.current}:${templateId}` }),
    onSuccess: ({ id }) => router.replace(`/phieu/${id}`),
  });
  return (
    <div className="mx-auto max-w-3xl">
      <PageHead title="Tạo phiếu" sub="Chọn loại phiếu bạn cần gửi." />
      <ErrorNote error={q.error ?? start.error} />
      {q.isLoading && <Loading />}
      {q.data?.length === 0 && (
        <Empty title="Chưa có quy trình nào đang mở">{me.role === 'member' ? 'Hãy nhờ Quản trị tạo quy trình cho phòng ban của bạn.' : <Link className="link" href="/quy-trinh/moi">Tạo quy trình từ mẫu có sẵn</Link>}</Empty>
      )}
      <ul className="sheet divide-y divide-line empty:hidden">
        {q.data?.map((t) => (
          <li key={t.id}>
            <button type="button" disabled={start.isPending} onClick={() => start.mutate(t.id)} className="block w-full px-4 py-4 text-left hover:bg-pen-soft disabled:opacity-60">
              <span className="block font-semibold">{t.name}</span>
              {t.description && <span className="block text-muted">{t.description}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TicketListPage() {
  const { name, me } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    next.delete('page');
    for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
    router.replace(`/phieu?${next}`, { scroll: false });
  };
  const query = params.toString();
  const q = useQuery({ queryKey: ['tickets', query], queryFn: () => api<{ total: number; page: number; items: TicketListItem[] }>('workflow', `/tickets?${query}`), placeholderData: (x) => x });
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api<TemplateInfo[]>('workflow', '/templates'), enabled: me.role !== 'member' });
  const toast = useToast();
  const exporting = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/workflow/tickets/export?${query}`);
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? 'Không xuất được. Hãy thử lại.');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob());
      a.download = `phieu-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    },
    onError: (e) => toast(errorText(e), 'bad'),
  });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / 50)) : 1;
  const page = q.data?.page ?? 1;
  return (
    <>
      <PageHead title="Phiếu" sub={q.data && `${q.data.total} phiếu`}><Button busy={exporting.isPending} onClick={() => exporting.mutate()}>Xuất Excel</Button></PageHead>
      <form
        className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]" role="search"
        onSubmit={(e) => { e.preventDefault(); set({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() }); }}
      >
        <input key={get('q')} name="q" type="search" defaultValue={get('q')} placeholder="Tìm theo mã hoặc tiêu đề, Enter để tìm" aria-label="Tìm phiếu" className="input" />
        <select aria-label="Phạm vi" className="input" value={get('scope')} onChange={(e) => set({ scope: e.target.value })}>
          <option value="">Mọi phiếu tôi xem được</option><option value="todo">Đang chờ tôi</option><option value="mine">Tôi tạo</option>
        </select>
        <select aria-label="Trạng thái" className="input" value={get('status')} onChange={(e) => set({ status: e.target.value })}>
          <option value="">Mọi trạng thái</option><option value="open">Chưa kết thúc</option>
          {(['running', 'needs_info', 'completed', 'rejected', 'cancelled'] as const).map((s) => <option key={s} value={s}>{statusText[s]}</option>)}
        </select>
        {me.role !== 'member' ? (
          <select aria-label="Quy trình" className="input" value={get('templateId')} onChange={(e) => set({ templateId: e.target.value, nodeId: '' })}>
            <option value="">Mọi quy trình</option>{templates.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        ) : <span className="hidden lg:block" />}
        <label className="flex items-center gap-2 px-1"><input type="checkbox" className="size-5 accent-pen" checked={get('overdue') === '1'} onChange={(e) => set({ overdue: e.target.checked ? '1' : '' })} /> Quá hạn</label>
      </form>
      {get('nodeId') && <p className="mb-3">Đang lọc theo một bước. <button type="button" className="link" onClick={() => set({ nodeId: '' })}>Bỏ lọc bước</button></p>}
      <ErrorNote error={q.error} />
      {q.isLoading && <Loading />}
      {q.data?.items.length === 0 && <Empty title="Không có phiếu nào khớp">Thử bỏ bớt bộ lọc.</Empty>}
      {!!q.data?.items.length && (
        <div className={cx('sheet overflow-hidden', q.isPlaceholderData && 'opacity-60')}>
          <table className="block w-full md:table">
            <thead className="hidden md:table-header-group">
              <tr className="bg-desk/70 text-left text-sm [&>th]:px-4 [&>th]:py-2.5 [&>th]:font-medium"><th>Phiếu</th><th>Trạng thái</th><th>Đang chờ</th><th>Người tạo</th><th>Ngày gửi</th></tr>
            </thead>
            <tbody className="block divide-y divide-line md:table-row-group">
              {q.data.items.map((t) => (
                <tr key={t.id} className="relative block px-4 py-3 hover:bg-desk/50 md:table-row md:[&>td]:px-4 md:[&>td]:py-3 md:[&>td]:align-top">
                  <td className="block md:table-cell md:max-w-md"><Link href={`/phieu/${t.id}`} className="font-medium break-words after:absolute after:inset-0">{t.title}</Link><span className="block text-sm text-muted">{t.code ?? 'Chưa gửi'}, {t.templateName}</span></td>
                  <td className="mt-1 mr-2 inline-block md:mt-0 md:table-cell"><StatusTag status={t.status} /></td>
                  <td className="inline-block text-sm md:table-cell">{t.nodeName && <><span className="block">{t.nodeName}</span><span className={t.overdue ? 'text-stamp' : 'text-muted'}>{t.waiting.map(name).join(', ')}{t.since && `, ${waited(t.since)}`}{t.overdue && ', quá hạn'}</span></>}</td>
                  <td className="hidden md:table-cell">{name(t.creatorId)}</td>
                  <td className="hidden whitespace-nowrap text-muted md:table-cell">{t.submittedAt && fullTime(t.submittedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav aria-label="Trang" className="mt-4 flex items-center justify-center gap-3">
          <Button small disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>Trước</Button><span>Trang {page} / {pages}</span><Button small disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>Sau</Button>
        </nav>
      )}
    </>
  );
}
