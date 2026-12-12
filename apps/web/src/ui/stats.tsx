'use client';
import { formatDate, formatNumber, shiftDate, vnDate } from '@ew/engine';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { StatsSummary, TemplateInfo } from '@/lib/types';
import { Button, cx, Empty, ErrorNote, Loading, PageHead } from './kit';

const SENT = '#3d55c4';
const DONE = '#1f8a5b';

const presets = [
  { label: '7 ngày', days: 6 },
  { label: '30 ngày', days: 29 },
  { label: '90 ngày', days: 89 },
  { label: '1 năm', days: 364 },
];

export function StatsPage() {
  const { me, org, name } = useSession();
  const today = vnDate(new Date());
  const [from, setFrom] = useState(shiftDate(today, -29));
  const [to, setTo] = useState(today);
  const [templateId, setTemplate] = useState('');
  const [by, setBy] = useState<'person' | 'department'>('person');
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api<TemplateInfo[]>('workflow', '/templates'), enabled: me.role !== 'member' });
  const q = useQuery({
    queryKey: ['stats', from, to, templateId],
    queryFn: () => api<StatsSummary>('workflow', `/reports/summary?from=${from}&to=${to}${templateId ? `&templateId=${templateId}` : ''}`),
    enabled: !!from && !!to, placeholderData: (x) => x,
  });
  const s = q.data;
  const time = (m: number | null) => (m === null ? 'Chưa có' : m < 1 ? 'Dưới 1 phút' : m < 60 ? `${m} phút` : s && m >= s.dayMinutes ? `${formatNumber(Math.round((m / s.dayMinutes) * 10) / 10)} ngày` : `${formatNumber(Math.round(m / 6) / 10)} giờ`);

  const rows = (() => {
    if (!s) return [];
    if (by === 'person') return s.people.map((p) => ({ key: p.userId, label: name(p.userId), ...p }));
    const groups = new Map<string, Omit<StatsSummary['people'][number], 'userId' | 'avgMinutes'> & { minutes: number }>();
    for (const p of s.people) {
      const id = org.users.find((u) => u.id === p.userId)?.departmentId ?? '';
      const g = groups.get(id) ?? { done: 0, withDue: 0, onTime: 0, open: 0, overdue: 0, returned: 0, minutes: 0 };
      for (const k of ['done', 'withDue', 'onTime', 'open', 'overdue', 'returned'] as const) g[k] += p[k];
      g.minutes += (p.avgMinutes ?? 0) * p.done;
      groups.set(id, g);
    }
    return [...groups].map(([id, g]) => ({ key: id, label: org.departments.find((d) => d.id === id)?.name ?? 'Chưa có phòng ban', ...g, avgMinutes: g.done ? Math.round(g.minutes / g.done) : null })).sort((a, b) => b.done - a.done);
  })();

  const figure = (label: string, value: string | number, tone?: string) => (
    <div className="px-4 py-3"><dt className="text-sm text-muted">{label}</dt><dd className={cx('text-2xl font-semibold tabular-nums', tone)}>{value}</dd></div>
  );
  const th = 'px-4 py-2.5 font-medium';
  const num = 'px-4 py-2.5 text-right tabular-nums';
  return (
    <>
      <PageHead title="Thống kê" sub="Thời gian xử lý tính theo giờ làm việc của công ty." />
      <div className="mb-5 flex flex-wrap items-end gap-2">
        <div className="flex rounded-md border border-line bg-paper p-0.5">
          {presets.map((p) => {
            const on = to === today && from === shiftDate(today, -p.days);
            return <button key={p.label} type="button" aria-pressed={on} onClick={() => { setFrom(shiftDate(today, -p.days)); setTo(today); }} className={cx('min-h-10 rounded px-3 font-medium', on ? 'bg-pen-soft text-pen-dark' : 'text-muted hover:text-ink')}>{p.label}</button>;
          })}
        </div>
        <label className="text-sm">Từ ngày<input type="date" className="input mt-0.5" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-sm">Đến ngày<input type="date" className="input mt-0.5" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></label>
        {me.role !== 'member' && (
          <label className="text-sm">Quy trình<select className="input mt-0.5" value={templateId} onChange={(e) => setTemplate(e.target.value)}><option value="">Mọi quy trình</option>{templates.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        )}
      </div>
      <ErrorNote error={q.error} action={<Button small onClick={() => q.refetch()}>Thử lại</Button>} />
      {!s ? q.isLoading && <Loading /> : (
        <div className={cx('space-y-6', q.isPlaceholderData && 'opacity-60')}>
          <dl className="sheet grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x">
            {figure('Phiếu đã gửi', s.tickets.submitted)}
            {figure('Hoàn thành', s.tickets.completed)}
            {figure('Bị từ chối', s.tickets.rejected)}
            {figure('Thời gian trung bình để xong', time(s.tickets.avgMinutes))}
          </dl>
          <Trend s={s} />
          <section aria-label="Theo người xử lý">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2>Ai đang xử lý bao nhiêu</h2>
              <select aria-label="Nhóm theo" className="input w-auto" value={by} onChange={(e) => setBy(e.target.value as 'person')}><option value="person">Theo người</option><option value="department">Theo phòng ban</option></select>
            </div>
            {rows.length === 0 ? <Empty title="Chưa có việc nào trong khoảng này">{me.role === 'member' ? 'Trang này có số liệu khi bạn là trưởng phòng hoặc quản lý trực tiếp của ai đó.' : 'Thử chọn khoảng thời gian dài hơn.'}</Empty> : (
              <div className="sheet overflow-x-auto">
                <table className="w-full min-w-[680px]">
                  <thead><tr className="bg-desk/70 text-left text-sm"><th className={th}>{by === 'person' ? 'Người' : 'Phòng ban'}</th><th className={cx(th, 'text-right')}>Đã xử lý</th><th className={th}>Đúng hạn</th><th className={cx(th, 'text-right')}>Thời gian trung bình</th><th className={cx(th, 'text-right')}>Đang chờ</th><th className={cx(th, 'text-right')}>Quá hạn</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {rows.map((r) => {
                      const rate = r.withDue ? Math.round((r.onTime / r.withDue) * 100) : null;
                      return (
                        <tr key={r.key}>
                          <td className="px-4 py-2.5 font-medium">{r.label}</td>
                          <td className={num}>{r.done}</td>
                          <td className="px-4 py-2.5">{rate === null ? <span className="text-muted">Chưa có</span> : <span className="flex items-center gap-2" title={`${r.onTime} trên ${r.withDue} việc có thời hạn`}><span className="h-2 w-24 overflow-hidden rounded-sm bg-line/60" aria-hidden><span className="block h-full bg-pen/80" style={{ width: `${rate}%` }} /></span><span className="tabular-nums">{rate}%</span></span>}</td>
                          <td className={num}>{time(r.avgMinutes)}</td>
                          <td className={num}>{r.open}</td>
                          <td className={cx(num, r.overdue > 0 && 'font-semibold text-stamp')}>{r.overdue}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {s.steps.length > 0 && (
            <section aria-label="Theo bước">
              <h2 className="mb-2">Bước nào mất nhiều thời gian nhất</h2>
              <div className="sheet overflow-x-auto">
                <table className="w-full min-w-[620px]">
                  <thead><tr className="bg-desk/70 text-left text-sm"><th className={th}>Bước</th><th className={th}>Quy trình</th><th className={cx(th, 'text-right')}>Thời gian trung bình</th><th className={cx(th, 'text-right')}>Đã xử lý</th><th className={cx(th, 'text-right')}>Bị trả lại</th><th className={cx(th, 'text-right')}>Đang chờ</th></tr></thead>
                  <tbody className="divide-y divide-line">{s.steps.map((r) => <tr key={r.key}><td className="px-4 py-2.5 font-medium">{r.name}</td><td className="px-4 py-2.5 text-muted">{r.templateName}</td><td className={num}>{time(r.avgMinutes)}</td><td className={num}>{r.done}</td><td className={num}>{r.returned}</td><td className={num}>{r.open}</td></tr>)}</tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}

/** Cột đôi theo ngày hoặc tuần. Di chuột, chạm hoặc dùng phím Tab để xem số của từng cột. */
function Trend({ s }: { s: StatsSummary }) {
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(1, ...s.trend.flatMap((t) => [t.submitted, t.completed]));
  const max = top <= 4 ? 4 : Math.ceil(top / 4) * 4;
  const label = (date: string) => (s.weekly ? `Tuần từ ${formatDate(date)}` : formatDate(date));
  const ticks = [0, Math.floor((s.trend.length - 1) / 2), s.trend.length - 1].filter((x, i, a) => a.indexOf(x) === i);
  const hit = at === null ? null : s.trend[at];
  const key = (color: string, text: string) => <span className="flex items-center gap-1.5"><span className="size-3 rounded-sm" style={{ background: color }} aria-hidden />{text}</span>;
  return (
    <section className="sheet p-4 sm:p-5" aria-label="Phiếu theo thời gian">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-1"><h2>Phiếu gửi và hoàn thành {s.weekly ? 'theo tuần' : 'theo ngày'}</h2><div className="flex gap-4 text-sm text-muted">{key(SENT, 'Đã gửi')}{key(DONE, 'Hoàn thành')}</div></div>
      <div className="relative ml-8 h-44" onPointerLeave={() => setAt(null)}>
        {[0, 0.5, 1].map((f) => <div key={f} className="absolute inset-x-0 border-t border-line/70" style={{ bottom: `${f * 100}%` }}><span className="absolute -left-8 w-6 -translate-y-1/2 text-right text-xs text-muted tabular-nums">{max * f}</span></div>)}
        <div className="absolute inset-0 flex">
          {s.trend.map((t, i) => (
            <button key={t.date} type="button" aria-label={`${label(t.date)}: gửi ${t.submitted}, hoàn thành ${t.completed}`} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} className={cx('flex min-w-0 flex-1 items-end justify-center gap-[2px] px-px outline-offset-[-2px]', at === i && 'bg-desk/70')}>
              {[[t.submitted, SENT], [t.completed, DONE]].map(([v, color]) => <span key={color} className="max-w-4 flex-1 rounded-t" style={{ height: `${((v as number) / max) * 100}%`, background: color as string }} />)}
            </button>
          ))}
        </div>
        {hit && (
          <div className="pointer-events-none absolute top-0 z-10 rounded-md border border-line bg-paper px-3 py-2 text-sm whitespace-nowrap shadow-lg" style={at! < s.trend.length / 2 ? { left: `calc(${((at! + 1) / s.trend.length) * 100}% + 6px)` } : { right: `calc(${100 - (at! / s.trend.length) * 100}% + 6px)` }}>
            <p className="font-medium">{label(hit.date)}</p><p>Đã gửi {hit.submitted}</p><p>Hoàn thành {hit.completed}</p>
          </div>
        )}
      </div>
      <div className="relative mt-1.5 ml-8 h-5 text-xs text-muted">{ticks.map((i) => <span key={i} className={cx('absolute', i === 0 ? 'left-0' : i === s.trend.length - 1 ? 'right-0' : '-translate-x-1/2')} style={i > 0 && i < s.trend.length - 1 ? { left: `${((i + 0.5) / s.trend.length) * 100}%` } : undefined}>{formatDate(s.trend[i]!.date).slice(0, 5)}</span>)}</div>
      <details className="mt-2 text-sm"><summary className="text-pen">Xem dạng bảng</summary>
        <div className="mt-2 max-h-64 overflow-y-auto"><table className="w-full max-w-md"><thead><tr className="text-left"><th className="py-1 font-medium">{s.weekly ? 'Tuần từ' : 'Ngày'}</th><th className="py-1 text-right font-medium">Đã gửi</th><th className="py-1 text-right font-medium">Hoàn thành</th></tr></thead><tbody>{s.trend.filter((t) => t.submitted || t.completed).map((t) => <tr key={t.date} className="border-t border-line"><td className="py-1">{formatDate(t.date)}</td><td className="py-1 text-right tabular-nums">{t.submitted}</td><td className="py-1 text-right tabular-nums">{t.completed}</td></tr>)}</tbody></table></div>
      </details>
    </section>
  );
}
