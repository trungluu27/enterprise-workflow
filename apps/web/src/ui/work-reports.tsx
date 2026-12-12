'use client';
import { formatDate, shiftDate, vnDate } from '@ew/engine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, errorText } from '@/lib/api';
import { savesSettled, trackSave } from '@/lib/pending';
import { useSession } from '@/lib/session';
import { dueText, shortTime } from '@/lib/time';
import type { ReportDepartment, WorkReport, WorkReportBrief } from '@/lib/types';
import { Button, Check, cx, Empty, ErrorNote, Loading, PageHead, SelectInput, Tag, TextArea, TextInput, useToast } from './kit';

export const periodTitle = (r: { periodStart: string; periodEnd: string }) =>
  r.periodStart === r.periodEnd ? `Báo cáo ngày ${formatDate(r.periodStart)}` : `Báo cáo tuần ${formatDate(r.periodStart).slice(0, 5)} – ${formatDate(r.periodEnd)}`;

export const ReportTag = ({ r }: { r: Pick<WorkReportBrief, 'status' | 'late' | 'dueAt'> }) =>
  r.status === 'submitted' ? <Tag className={r.late ? 'bg-wait-soft text-wait' : 'bg-done-soft text-done'}>{r.late ? 'Nộp muộn' : 'Đã nộp'}</Tag> : <Tag className={r.late ? 'bg-stamp-soft text-stamp' : 'bg-desk text-muted'}>{r.late ? 'Chưa nộp' : dueText(r.dueAt)}</Tag>;

export function WorkReportsPage() {
  const router = useRouter();
  const params = useSearchParams();
  const departments = useQuery({ queryKey: ['report-departments'], queryFn: () => api<ReportDepartment[]>('workflow', '/work-reports/departments') });
  const leads = !!departments.data?.length;
  const tab = params.get('tab') === 'phong' && leads ? 'phong' : 'toi';
  const go = (id: string) => router.replace(id === 'phong' ? '/bao-cao?tab=phong' : '/bao-cao');
  return (
    <>
      <PageHead title="Báo cáo công việc" />
      {leads && (
        <div role="tablist" className="mb-5 flex gap-5 border-b border-line">
          {[['toi', 'Của tôi'], ['phong', 'Của phòng']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => go(id!)} className={cx('border-b-2 px-1 py-2.5 font-medium', tab === id ? 'border-pen text-pen' : 'border-transparent text-muted hover:text-ink')}>{label}</button>)}
        </div>
      )}
      <ErrorNote error={departments.error} />
      {departments.isLoading ? <Loading /> : tab === 'phong' ? <TeamReports departments={departments.data!} /> : <MyReports />}
    </>
  );
}

function MyReports() {
  const q = useQuery({ queryKey: ['my-reports'], queryFn: () => api<{ items: WorkReportBrief[] }>('workflow', '/work-reports/mine') });
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <Loading />;
  if (!q.data.items.length) return <Empty title="Bạn chưa có báo cáo nào phải nộp">Khi phòng ban của bạn bật báo cáo ngày hoặc tuần, báo cáo sẽ tự hiện ở đây.</Empty>;
  return (
    <ul className="sheet max-w-3xl divide-y divide-line">
      {q.data.items.map((r) => <li key={r.id}><Link href={`/bao-cao/${r.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-desk/50"><span><span className="block font-medium">{periodTitle(r)}</span><span className="text-sm text-muted">{r.submittedAt ? `Nộp lúc ${shortTime(r.submittedAt)}` : `Hạn nộp ${shortTime(r.dueAt)}`}</span></span><ReportTag r={r} /></Link></li>)}
    </ul>
  );
}

const Items = ({ items }: { items: WorkReport['items'] }) =>
  items.length ? <ul className="space-y-0.5">{items.map((i) => <li key={i.ticketId}><span className="text-sm text-muted">{i.code}</span> {i.title} <span className="text-sm text-muted">({i.steps})</span></li>)}</ul> : null;

function Content({ r }: { r: WorkReport }) {
  const part = (title: string, text: string, extra?: React.ReactNode) => (text || extra) && <div><dt className="text-sm text-muted">{title}</dt><dd className="break-words whitespace-pre-wrap">{text}{extra}</dd></div>;
  return <dl className="space-y-3">{part('Đã làm', r.done, r.items.length > 0 && <Items items={r.items} />)}{part('Đang vướng', r.blocked)}{part('Kế hoạch tiếp theo', r.plan)}</dl>;
}

function TeamReports({ departments }: { departments: ReportDepartment[] }) {
  const { name } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const department = departments.find((d) => d.id === params.get('phong')) ?? departments.find((d) => d.setting.enabled) ?? departments[0]!;
  const date = params.get('ngay') ?? vnDate(new Date());
  const [settings, setSettings] = useState(false);
  const go = (p: { phong?: string; ngay?: string }) => router.replace(`/bao-cao?${new URLSearchParams({ tab: 'phong', phong: department.id, ngay: date, ...p })}`, { scroll: false });
  const step = department.setting.frequency === 'week' ? 7 : 1;
  const q = useQuery({ queryKey: ['team-reports', department.id, date], queryFn: () => api<{ reports: WorkReport[] }>('workflow', `/work-reports/team?departmentId=${department.id}&date=${date}`), placeholderData: (x) => x });
  const reports = q.data?.reports ?? [];
  const sent = reports.filter((r) => r.status === 'submitted');
  const missing = reports.filter((r) => r.status === 'pending');
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {departments.length > 1 && <select aria-label="Phòng ban" className="input w-auto" value={department.id} onChange={(e) => go({ phong: e.target.value })}>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
        <Button onClick={() => go({ ngay: shiftDate(date, -step) })}>{step === 7 ? 'Tuần trước' : 'Hôm trước'}</Button>
        <input type="date" aria-label="Ngày" className="input w-auto" value={date} onChange={(e) => e.target.value && go({ ngay: e.target.value })} />
        <Button onClick={() => go({ ngay: shiftDate(date, step) })}>{step === 7 ? 'Tuần sau' : 'Hôm sau'}</Button>
        <Button tone="quiet" aria-expanded={settings} onClick={() => setSettings(!settings)}>Cài đặt báo cáo</Button>
      </div>
      {settings && <Settings key={department.id} d={department} onClose={() => setSettings(false)} />}
      <ErrorNote error={q.error} />
      {q.isLoading ? <Loading /> : reports.length === 0 ? (
        <Empty title={department.setting.enabled ? 'Không có báo cáo nào trong kỳ này' : `${department.name} chưa bật báo cáo`}>{department.setting.enabled ? 'Ngày nghỉ và ngày trước khi bật thì không có báo cáo.' : <button type="button" className="link" onClick={() => setSettings(true)}>Bật báo cáo ngày hoặc tuần</button>}</Empty>
      ) : (
        <div className={cx(q.isPlaceholderData && 'opacity-60')}>
          <p className="mb-3"><span className="font-semibold">{periodTitle(reports[0]!)}:</span> {sent.length} trên {reports.length} người đã nộp.{missing.length > 0 && <span className="text-stamp"> Chưa nộp: {missing.map((r) => name(r.userId)).join(', ')}.</span>}</p>
          <ul className="sheet divide-y divide-line">
            {sent.map((r) => <li key={r.id} className="px-4 py-4 sm:px-5"><div className="mb-2 flex flex-wrap items-center gap-2"><h2>{name(r.userId)}</h2><ReportTag r={r} /><span className="text-sm text-muted">{shortTime(r.submittedAt!)}</span></div><Content r={r} /></li>)}
            {sent.length === 0 && <li className="px-4 py-6 text-center text-muted">Chưa ai nộp.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

const weekdays = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];
function Settings({ d, onClose }: { d: ReportDepartment; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [s, setS] = useState(d.setting);
  const save = useMutation({
    mutationFn: () => api('workflow', `/work-reports/settings/${d.id}`, { method: 'PUT', body: s }),
    onSuccess: () => {
      toast(s.enabled ? 'Đã lưu. Báo cáo kỳ này hiện ra sau khoảng nửa phút.' : 'Đã tắt báo cáo');
      client.invalidateQueries({ queryKey: ['report-departments'] });
      setTimeout(() => client.invalidateQueries({ queryKey: ['team-reports'] }), 32_000);
      onClose();
    },
  });
  return (
    <form className="sheet mb-5 max-w-2xl space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <h2>Báo cáo của {d.name}</h2>
      <ErrorNote error={save.error} />
      <Check label="Yêu cầu nộp báo cáo" hint="Mọi người trong phòng trừ trưởng phòng." checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />
      {s.enabled && (
        <div className="grid gap-4 sm:grid-cols-3">
          <SelectInput label="Nộp" value={s.frequency} onChange={(e) => setS({ ...s, frequency: e.target.value as 'day' })}><option value="day">Mỗi ngày làm việc</option><option value="week">Mỗi tuần</option></SelectInput>
          {s.frequency === 'week' && <SelectInput label="Hạn vào" value={s.dueWeekday} onChange={(e) => setS({ ...s, dueWeekday: Number(e.target.value) })}>{weekdays.map((w, i) => <option key={w} value={i + 1}>{w}</option>)}</SelectInput>}
          <TextInput type="time" label="Trước" required value={s.dueTime} onChange={(e) => setS({ ...s, dueTime: e.target.value })} />
        </div>
      )}
      <p className="text-sm text-muted">Hệ thống nhắc trước hạn một giờ. Ngày nghỉ theo lịch làm việc của công ty thì không phải nộp.</p>
      <div className="flex gap-2"><Button type="submit" tone="primary" busy={save.isPending}>Lưu cài đặt</Button><Button onClick={onClose}>Đóng</Button></div>
    </form>
  );
}

export function WorkReportPage({ id }: { id: string }) {
  const { me, name } = useSession();
  const q = useQuery({ queryKey: ['work-report', id], queryFn: () => savesSettled(id).then(() => api<WorkReport & { editable: boolean }>('workflow', `/work-reports/${id}`)), refetchOnMount: 'always', refetchOnWindowFocus: false });
  if (!q.data || !q.isFetchedAfterMount) return q.error ? <ErrorNote error={q.error instanceof ApiError && q.error.status === 404 ? 'Không tìm thấy báo cáo, hoặc bạn không được xem báo cáo này.' : q.error} /> : <Loading />;
  const r = q.data;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHead title={periodTitle(r)} sub={<span className="flex flex-wrap items-center gap-2">{r.userId !== me.id && <span>{name(r.userId)}</span>}<ReportTag r={r} /><span>{r.submittedAt ? `Nộp lúc ${shortTime(r.submittedAt)}` : `Hạn nộp ${shortTime(r.dueAt)}`}</span></span>} />
      {r.editable ? <ReportForm key={`${r.id}:${r.submittedAt}`} r={r} /> : <div className="sheet p-5">{r.status === 'submitted' ? <Content r={r} /> : <p className="text-muted">{name(r.userId)} chưa nộp báo cáo này.</p>}</div>}
    </div>
  );
}

function ReportForm({ r }: { r: WorkReport }) {
  const client = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const again = r.status === 'submitted';
  // Sửa báo cáo đã nộp thì không tự lưu lên máy chủ, vì trưởng phòng sẽ thấy bản dở dang; giữ tạm trên máy này.
  const keep = `bao-cao:${r.id}`;
  const [v, setV] = useState(() => {
    const now = { done: r.done, blocked: r.blocked, plan: r.plan, excluded: r.excluded };
    const held = again ? sessionStorage.getItem(keep) : null;
    return held ? { ...now, ...(JSON.parse(held) as typeof now) } : now;
  });
  const [restored] = useState(() => again && sessionStorage.getItem(keep) !== null);
  useEffect(() => {
    if (again && v !== stored.current) sessionStorage.setItem(keep, JSON.stringify(v));
  }, [again, keep, v]);
  const latest = useRef(v);
  latest.current = v;
  const stored = useRef(v);
  const finished = useRef(false);
  const [status, setStatus] = useState<'saved' | 'saving' | 'failed'>('saved');
  const save = useCallback(async () => {
    const now = latest.current;
    if (again || finished.current || now === stored.current) return;
    try {
      await trackSave(r.id, api('workflow', `/work-reports/${r.id}/draft`, { method: 'PUT', body: now }));
      stored.current = now;
      if (latest.current === now) setStatus('saved');
    } catch (e) {
      setStatus('failed');
      throw e;
    }
  }, [again, r.id]);
  useEffect(() => {
    if (v === stored.current || again) return;
    setStatus('saving');
    const timer = setTimeout(() => save().catch(() => {}), 800);
    return () => clearTimeout(timer);
  }, [again, save, v]);
  useEffect(() => {
    if (status !== 'failed') return;
    const timer = setInterval(() => save().catch(() => {}), 10_000);
    return () => clearInterval(timer);
  }, [save, status]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => !finished.current && latest.current !== stored.current && e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('beforeunload', warn); save().catch(() => {}); };
  }, [save]);
  const submit = useMutation({
    mutationFn: () => savesSettled(r.id).then(() => api('workflow', `/work-reports/${r.id}/submit`, { method: 'POST', body: { ...v, shown: r.items.map((i) => i.ticketId) } })),
    onSuccess: () => {
      finished.current = true;
      sessionStorage.removeItem(keep);
      toast('Đã nộp báo cáo');
      for (const k of ['my-reports', 'work-report', 'team-reports', 'home']) client.invalidateQueries({ queryKey: [k] });
      router.push('/bao-cao');
    },
  });
  const area = (k: 'done' | 'blocked' | 'plan', label: string, hint?: string, rows = 4) => <TextArea label={label} hint={hint} rows={rows} maxLength={10_000} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />;
  return (
    <form className="sheet space-y-5 p-5" onSubmit={(e) => { e.preventDefault(); submit.mutate(); }}>
      {r.items.length > 0 && (
        <fieldset>
          <legend className="text-sm font-medium">Phiếu bạn đã xử lý trong kỳ này</legend>
          <p className="text-sm text-muted">Tự lấy từ hệ thống. Bỏ chọn phiếu bạn không muốn trưởng phòng thấy tên.</p>
          {r.items.map((i) => <Check key={i.ticketId} label={<>{i.title} <span className="text-sm text-muted">{i.code}, {i.steps}</span></>} checked={!v.excluded.includes(i.ticketId)} onChange={(e) => setV({ ...v, excluded: e.target.checked ? v.excluded.filter((x) => x !== i.ticketId) : [...v.excluded, i.ticketId] })} />)}
        </fieldset>
      )}
      {area('done', r.items.length ? 'Việc khác đã làm' : 'Đã làm', undefined, 5)}
      {area('blocked', 'Đang vướng', 'Cần ai giúp gì thì ghi ở đây.', 3)}
      {area('plan', 'Kế hoạch tiếp theo', undefined, 3)}
      <ErrorNote error={submit.error ? errorText(submit.error) : status === 'failed' ? 'Chưa lưu được bản nháp. Hệ thống sẽ tự thử lại, đừng đóng trang này.' : null} />
      <div className="flex flex-wrap items-center gap-3"><Button type="submit" tone="primary" busy={submit.isPending}>{again ? 'Nộp lại' : 'Nộp báo cáo'}</Button><span className="text-sm text-muted" aria-live="polite">{again ? (restored ? 'Đã khôi phục phần bạn sửa dở. Bấm Nộp lại để lưu.' : 'Sửa được tới hạn nộp. Bấm Nộp lại để lưu.') : { saved: 'Tự lưu nháp khi bạn gõ.', saving: 'Đang lưu nháp', failed: '' }[status]}</span></div>
    </form>
  );
}
