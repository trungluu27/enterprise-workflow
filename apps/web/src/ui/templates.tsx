'use client';
import { blankDefinition, buildTemplate, roleNames, templateCatalog, type TemplateKind, type TemplateRole } from '@ew/engine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';
import { shortTime, waited } from '@/lib/time';
import type { StuckGroup, TemplateInfo } from '@/lib/types';
import { MoneyInput } from './form';
import { Button, cx, Empty, ErrorNote, Labeled, LinkButton, Loading, PageHead, SelectInput, Tag, TextInput } from './kit';

const statusView = { draft: ['Chưa phát hành', 'bg-desk text-muted'], active: ['Đang dùng', 'bg-done-soft text-done'], paused: ['Tạm dừng', 'bg-wait-soft text-wait'] } as const;

export function TemplatesPage() {
  const { name } = useSession();
  const q = useQuery({ queryKey: ['templates'], queryFn: () => api<TemplateInfo[]>('workflow', '/templates') });
  return (
    <>
      <PageHead title="Quy trình"><LinkButton href="/quy-trinh/moi" tone="primary">Tạo quy trình</LinkButton></PageHead>
      <ErrorNote error={q.error} />
      {q.isLoading && <Loading />}
      {q.data?.length === 0 && <Empty title="Chưa có quy trình nào">Bắt đầu nhanh nhất là <Link className="link" href="/quy-trinh/moi">chọn một mẫu có sẵn</Link> rồi sửa cho hợp công ty bạn.</Empty>}
      <ul className="sheet divide-y divide-line empty:hidden">
        {q.data?.map((t) => (
          <li key={t.id}>
            <Link href={`/quy-trinh/${t.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-desk/50">
              <span className="min-w-0"><span className="block font-semibold break-words">{t.name}</span><span className="block text-sm text-muted">{t.code}, phụ trách: {name(t.ownerId)}, sửa {shortTime(t.updatedAt)}</span></span>
              <span className="flex gap-2">{t.published && t.hasChanges && <Tag className="bg-pen-soft text-pen-dark">Có thay đổi chưa phát hành</Tag>}<Tag className={statusView[t.status][1]}>{statusView[t.status][0]}</Tag></span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export function NewTemplatePage() {
  const { org } = useSession();
  const router = useRouter();
  const client = useQueryClient();
  const [kind, setKind] = useState<TemplateKind | 'blank' | null>(null);
  const [people, setPeople] = useState<Partial<Record<TemplateRole, string>>>({});
  const [threshold, setThreshold] = useState<number | null>(20_000_000);
  const info = kind && kind !== 'blank' ? templateCatalog[kind] : null;
  const create = useMutation({
    mutationFn: (b: { name: string; code: string }) =>
      api<{ id: string }>('workflow', '/templates', { method: 'POST', body: { ...b, description: info?.description ?? '', definition: info ? buildTemplate(kind as TemplateKind, people, threshold ?? undefined) : blankDefinition() } }),
    onSuccess: ({ id }) => { client.invalidateQueries({ queryKey: ['templates'] }); router.replace(`/quy-trinh/${id}`); },
  });
  const users = org.users.filter((u) => u.status !== 'locked');
  return (
    <div className="mx-auto max-w-3xl">
      <PageHead title="Tạo quy trình" sub="Chọn mẫu gần giống nhất. Mọi thứ đều sửa được sau đó." />
      <div className="sheet divide-y divide-line" role="radiogroup" aria-label="Mẫu">
        {[...Object.entries(templateCatalog).map(([id, c]) => ({ id: id as TemplateKind | 'blank', name: c.name, description: c.description })), { id: 'blank' as const, name: 'Trang trắng', description: 'Tự vẽ từ đầu.' }].map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={kind === c.id} onClick={() => { setKind(c.id); create.reset(); }} className={cx('block w-full px-4 py-4 text-left', kind === c.id ? 'bg-pen-soft shadow-[inset_4px_0_0_var(--color-pen)]' : 'hover:bg-desk/50')}>
            <span className="block font-semibold">{c.name}</span><span className="block text-muted">{c.description}</span>
          </button>
        ))}
      </div>
      {kind && (
        <form key={kind} className="sheet mt-5 space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); create.mutate({ name: String(f.name), code: String(f.code) }); }}>
          <ErrorNote error={create.error} />
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px]">
            <TextInput name="name" label="Tên quy trình" required defaultValue={info?.name} maxLength={200} />
            <TextInput name="code" label="Mã" required defaultValue={info?.code} maxLength={8} pattern="[A-Za-z0-9]{1,8}" title="1 đến 8 chữ cái không dấu hoặc chữ số" error={create.error instanceof ApiError && create.error.code === 'CODE_TAKEN' ? 'Mã này đã được dùng.' : undefined} hint="Ví dụ TT, MH2" />
          </div>
          {info?.roles.map((r) => (
            <SelectInput key={r} label={`Ai là ${roleNames[r].toLowerCase()}?`} value={people[r] ?? ''} onChange={(e) => setPeople({ ...people, [r]: e.target.value || undefined })} hint={users.length < 2 ? <>Công ty mới có một người. Bạn có thể chọn sau, hoặc <Link className="link" href="/cong-ty">mời người trước</Link>.</> : 'Có thể để trống và chọn sau.'}>
              <option value="">Chọn sau</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.status === 'pending' ? ' (chưa tham gia)' : ''}</option>)}
            </SelectInput>
          ))}
          {info?.threshold && <Labeled label="Từ số tiền này trở lên thì giám đốc duyệt">{(a) => <MoneyInput {...a} value={threshold} onChange={setThreshold} />}</Labeled>}
          <Button type="submit" tone="primary" busy={create.isPending}>Tạo và mở để sửa</Button>
        </form>
      )}
    </div>
  );
}

export function StuckPage() {
  const { name } = useSession();
  const q = useQuery({ queryKey: ['stuck'], queryFn: () => api<StuckGroup[]>('workflow', '/reports/stuck'), refetchInterval: 60_000 });
  return (
    <>
      <PageHead title="Đang tắc ở đâu" sub="Các phiếu chưa kết thúc, xếp theo số quá hạn." />
      <ErrorNote error={q.error} />
      {q.isLoading && <Loading />}
      {q.data?.length === 0 && <Empty title="Không có phiếu nào đang chờ">Các quy trình bạn phụ trách đều đã xử lý xong.</Empty>}
      <div className="space-y-6">
        {q.data?.map((g) => {
          const max = Math.max(...g.steps.map((s) => s.count));
          return (
            <section key={g.templateId} aria-label={g.name}>
              <h2 className="mb-2">{g.name} <span className="font-normal text-muted">{g.total} phiếu đang chờ{g.overdue > 0 && <>, <span className="font-medium text-stamp">{g.overdue} quá hạn</span></>}</span></h2>
              <ul className="sheet divide-y divide-line">
                {g.steps.map((s) => (
                  <li key={s.nodeId} className="grid gap-x-5 gap-y-1 px-4 py-3 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,3fr)]">
                    <div>
                      <Link className="link" href={`/phieu?templateId=${g.templateId}&nodeId=${encodeURIComponent(s.nodeId)}`}>{s.nodeName}</Link>
                      <p className="text-sm text-muted">{s.holders.map(name).join(', ')}</p>
                    </div>
                    <div className="self-center">
                      <div className="flex h-3 max-w-64 overflow-hidden rounded-sm" style={{ width: `${Math.max(6, (s.count / max) * 100)}%` }} aria-hidden>
                        {s.overdue > 0 && <span className="bg-stamp" style={{ flex: s.overdue }} />}{s.count > s.overdue && <span className="bg-pen/70" style={{ flex: s.count - s.overdue }} />}
                      </div>
                      <p className="mt-1 text-sm">{s.count} phiếu{s.overdue > 0 && <span className="text-stamp">, {s.overdue} quá hạn</span>}</p>
                    </div>
                    <p className="min-w-0 self-center text-sm">Lâu nhất {waited(s.oldest.since)}: <Link className="link break-words" href={`/phieu/${s.oldest.id}`}>{s.oldest.title}</Link></p>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
