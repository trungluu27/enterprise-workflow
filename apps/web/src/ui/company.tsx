'use client';
import { roleLabels, type Role } from '@ew/contracts';
import { formatDate, type Calendar } from '@ew/engine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Company, Department, Member } from '@/lib/types';
import { DelegationSection, SignatureSection } from './signing';
import { Button, Check, CopyLink, cx, Dialog, Empty, ErrorNote, Loading, PageHead, SelectInput, Tag, TextInput, useToast } from './kit';

type Tab = 'people' | 'departments' | 'calendar';
export function CompanyPage() {
  const { me } = useSession();
  const [tab, setTab] = useState<Tab>('people');
  const members = useQuery({ queryKey: ['members'], queryFn: () => api<Member[]>('identity', '/users') });
  const departments = useQuery({ queryKey: ['departments'], queryFn: () => api<Department[]>('identity', '/departments') });
  if (me.role !== 'admin') return <Empty title="Chỉ Quản trị mở được trang này" />;
  const head = (id: Tab, label: string) => (
    <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cx('border-b-2 px-1 py-2.5 font-medium', tab === id ? 'border-pen text-pen' : 'border-transparent text-muted hover:text-ink')}>{label}</button>
  );
  const error = members.error ?? departments.error;
  return (
    <>
      <PageHead title={me.company} />
      <div role="tablist" className="mb-5 flex gap-5 overflow-x-auto border-b border-line">{head('people', 'Người dùng')}{head('departments', 'Phòng ban')}{head('calendar', 'Lịch làm việc')}</div>
      <ErrorNote error={error} />
      {tab === 'calendar' ? <CalendarTab /> : !members.data || !departments.data ? !error && <Loading /> : tab === 'people' ? <People members={members.data} departments={departments.data} /> : <Departments members={members.data} departments={departments.data} />}
    </>
  );
}

function useRefresh() {
  const client = useQueryClient();
  return () => {
    for (const k of ['members', 'departments', 'me']) client.invalidateQueries({ queryKey: [k] });
    // Danh bạ ở service Quy trình cập nhật sau khoảng một giây.
    setTimeout(() => client.invalidateQueries({ queryKey: ['org'] }), 1500);
  };
}
const statusLabels = { pending: 'Chờ tham gia', active: 'Đang dùng', locked: 'Đã khóa' } as const;
const linkUrl = (kind: 'invite' | 'reset', token: string) => `${location.origin}/${kind === 'invite' ? 'moi' : 'dat-lai-mat-khau'}/${token}`;

function People({ members, departments }: { members: Member[]; departments: Department[] }) {
  const { me } = useSession();
  const refresh = useRefresh();
  const toast = useToast();
  const [edit, setEdit] = useState<Member | 'new' | null>(null);
  const [lock, setLock] = useState<Member | null>(null);
  const [link, setLink] = useState<{ user: Member; kind: 'invite' | 'reset'; token: string } | null>(null);
  const act = useMutation({
    mutationFn: ({ user, path }: { user: Member; path: string }) => api<{ token?: string }>('identity', `/users/${user.id}/${path}`, { method: 'POST', body: {} }),
    onSuccess: (r, { user, path }) => {
      if (r.token) setLink({ user, kind: path === 'invite-link' ? 'invite' : 'reset', token: r.token });
      else toast(path === 'unlock' ? `Đã mở khóa ${user.name}` : 'Đã thu hồi đường dẫn');
      refresh();
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  const name = (id: string | null) => members.find((m) => m.id === id)?.name;
  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3"><p className="text-muted">{members.filter((m) => m.status !== 'locked').length} người</p><Button tone="primary" onClick={() => setEdit('new')}>Mời người</Button></div>
      <ul className="sheet divide-y divide-line">
        {members.map((m) => (
          <li key={m.id} className={cx('flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3', m.status === 'locked' && 'bg-desk/50')}>
            <div className="min-w-0">
              <p className="font-medium break-words">{m.name} {m.status !== 'active' && <Tag className={m.status === 'pending' ? 'bg-wait-soft text-wait' : 'bg-desk text-muted'}>{statusLabels[m.status]}</Tag>}</p>
              <p className="text-sm break-all text-muted">{m.email}</p>
              <p className="text-sm text-muted">{[roleLabels[m.role], departments.find((d) => d.id === m.departmentId)?.name, m.managerId && `quản lý: ${name(m.managerId)}`].filter(Boolean).join(', ')}</p>
            </div>
            <div className="flex flex-wrap gap-1">
              {m.status === 'pending' && <><Button small onClick={() => act.mutate({ user: m, path: 'invite-link' })}>Lấy đường dẫn mời</Button><Button small tone="quiet" onClick={() => act.mutate({ user: m, path: 'revoke-link' })}>Thu hồi đường dẫn</Button></>}
              {m.status === 'active' && m.id !== me.id && <Button small tone="quiet" onClick={() => act.mutate({ user: m, path: 'reset-link' })}>Đặt lại mật khẩu</Button>}
              {m.status !== 'locked' ? <><Button small tone="quiet" onClick={() => setEdit(m)}>Sửa</Button>{m.id !== me.id && <Button small tone="quiet" className="text-stamp" onClick={() => setLock(m)}>Khóa</Button>}</> : <Button small onClick={() => act.mutate({ user: m, path: 'unlock' })}>Mở khóa</Button>}
            </div>
          </li>
        ))}
      </ul>
      {edit && <EditMember member={edit === 'new' ? null : edit} {...{ members, departments }} onClose={() => setEdit(null)} onDone={(user, token) => { setEdit(null); refresh(); if (token) setLink({ user, kind: 'invite', token }); else toast(`Đã lưu ${user.name}`); }} />}
      {lock && <LockMember member={lock} members={members} onClose={() => setLock(null)} onDone={() => { toast(`Đã khóa ${lock.name} và bàn giao việc`); setLock(null); refresh(); }} />}
      <Dialog open={!!link} onClose={() => setLink(null)} title={link?.kind === 'invite' ? `Mời ${link.user.name}` : `Đặt lại mật khẩu cho ${link?.user.name}`}>
        {link && <div className="space-y-3"><p>Gửi đường dẫn này cho {link.user.name}, ví dụ qua Zalo. Đường dẫn dùng một lần và hết hạn sau {link.kind === 'invite' ? '7 ngày' : '24 giờ'}.</p><CopyLink url={linkUrl(link.kind, link.token)} /><p className="text-sm text-muted">Ai có đường dẫn này đều vào được tài khoản của {link.user.name}, nên chỉ gửi cho đúng người.</p></div>}
      </Dialog>
    </>
  );
}

function EditMember({ member, members, departments, onClose, onDone }: { member: Member | null; members: Member[]; departments: Department[]; onClose: () => void; onDone: (m: Member, token?: string) => void }) {
  const save = useMutation({
    mutationFn: async (body: object) => {
      if (member) return { user: await api<Member>('identity', `/users/${member.id}`, { method: 'PATCH', body }), token: undefined };
      return api<{ user: Member; token: string }>('identity', '/users', { method: 'POST', body });
    },
    onSuccess: (r) => onDone(r.user, r.token),
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    save.mutate({ name: f.name, role: f.role, managerId: f.managerId || null, departmentId: f.departmentId || null, ...(member ? {} : { email: f.email }) });
  };
  return (
    <Dialog open onClose={onClose} title={member ? `Sửa ${member.name}` : 'Mời người'}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorNote error={save.error} />
        <TextInput name="name" label="Họ tên" required defaultValue={member?.name} maxLength={100} autoFocus />
        {!member && <TextInput name="email" type="email" label="Email" required hint="Người được mời dùng email này để đăng nhập." />}
        <SelectInput name="role" label="Vai trò" defaultValue={member?.role ?? 'member'}>{(Object.keys(roleLabels) as Role[]).reverse().map((r) => <option key={r} value={r}>{roleLabels[r]}</option>)}</SelectInput>
        <SelectInput name="departmentId" label="Phòng ban" defaultValue={member?.departmentId ?? ''}><option value="">Không có</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</SelectInput>
        <SelectInput name="managerId" label="Quản lý trực tiếp" defaultValue={member?.managerId ?? ''} hint="Để trống thì trưởng phòng là quản lý trực tiếp."><option value="">Theo trưởng phòng</option>{members.filter((m) => m.id !== member?.id && m.status !== 'locked').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectInput>
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Đóng</Button><Button type="submit" tone="primary" busy={save.isPending}>{member ? 'Lưu' : 'Tạo đường dẫn mời'}</Button></div>
      </form>
    </Dialog>
  );
}

function LockMember({ member, members, onClose, onDone }: { member: Member; members: Member[]; onClose: () => void; onDone: () => void }) {
  const [replacementId, setReplacement] = useState('');
  const [ownerId, setOwner] = useState('');
  const save = useMutation({
    mutationFn: () => api('identity', `/users/${member.id}/lock`, { method: 'POST', body: { replacementId, ...(ownerId ? { ownerId } : {}) } }),
    onSuccess: onDone,
  });
  const options = members.filter((m) => m.id !== member.id && m.status === 'active');
  const needsOwner = !!ownerId || (save.error instanceof ApiError && save.error.code === 'OWNER_REQUIRED');
  return (
    <Dialog open onClose={onClose} title={`Khóa ${member.name}`}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <p>{member.name} sẽ không đăng nhập được nữa. Việc đang chờ, vị trí trong quy trình và vai trò quản lý chuyển sang người bạn chọn.</p>
        <ErrorNote error={save.error} />
        <SelectInput label="Người nhận bàn giao" required value={replacementId} onChange={(e) => { setReplacement(e.target.value); setOwner(''); save.reset(); }}><option value="">Chọn người</option>{options.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectInput>
        {needsOwner && <SelectInput label="Người phụ trách quy trình mới" required value={ownerId} onChange={(e) => setOwner(e.target.value)}><option value="">Chọn người</option>{options.filter((m) => m.role !== 'member').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectInput>}
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Đóng</Button><Button type="submit" tone="danger" disabled={!replacementId || (needsOwner && !ownerId)} busy={save.isPending}>Khóa và bàn giao</Button></div>
      </form>
    </Dialog>
  );
}

function Departments({ members, departments }: { members: Member[]; departments: Department[] }) {
  const refresh = useRefresh();
  const toast = useToast();
  const [edit, setEdit] = useState<Department | 'new' | null>(null);
  const current = edit === 'new' ? null : edit;
  const save = useMutation({
    mutationFn: (body: object) => api('identity', current ? `/departments/${current.id}` : '/departments', { method: current ? 'PATCH' : 'POST', body }),
    onSuccess: () => { setEdit(null); refresh(); },
  });
  const remove = useMutation({ mutationFn: (d: Department) => api('identity', `/departments/${d.id}`, { method: 'DELETE' }), onSuccess: refresh, onError: (e) => toast(e.message, 'bad') });
  return (
    <>
      <div className="mb-4 flex justify-end"><Button tone="primary" onClick={() => { save.reset(); setEdit('new'); }}>Thêm phòng ban</Button></div>
      {departments.length === 0 ? <Empty title="Chưa có phòng ban">Phòng ban giúp tìm đúng quản lý duyệt và giới hạn ai được dùng quy trình nào.</Empty> : (
        <ul className="sheet divide-y divide-line">
          {departments.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div><p className="font-medium">{d.name}</p><p className="text-sm text-muted">{d.headId ? `Trưởng phòng: ${members.find((m) => m.id === d.headId)?.name}` : 'Chưa có trưởng phòng'}, {members.filter((m) => m.departmentId === d.id && m.status !== 'locked').length} người</p></div>
              <div className="flex gap-1"><Button small tone="quiet" onClick={() => { save.reset(); setEdit(d); }}>Sửa</Button><Button small tone="quiet" className="text-stamp" onClick={() => remove.mutate(d)}>Xóa</Button></div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!edit} onClose={() => setEdit(null)} title={current ? `Sửa ${current.name}` : 'Thêm phòng ban'}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); save.mutate({ name: f.get('name'), headId: f.get('headId') || null }); }}>
          <ErrorNote error={save.error} />
          <TextInput name="name" label="Tên phòng ban" required maxLength={100} defaultValue={current?.name} autoFocus />
          <SelectInput name="headId" label="Trưởng phòng" defaultValue={current?.headId ?? ''}><option value="">Chưa có</option>{members.filter((m) => m.status !== 'locked').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectInput>
          <div className="flex justify-end gap-2"><Button onClick={() => setEdit(null)}>Đóng</Button><Button type="submit" tone="primary" busy={save.isPending}>Lưu</Button></div>
        </form>
      </Dialog>
    </>
  );
}

function CalendarTab() {
  const q = useQuery({ queryKey: ['company'], queryFn: () => api<Company>('identity', '/company') });
  // Form chép dữ liệu một lần lúc mở nên phải chờ bản vừa tải.
  if (!q.data || (!q.isFetchedAfterMount && q.isFetching)) return q.error ? <ErrorNote error={q.error} /> : <Loading />;
  return <CalendarForm initial={q.data.calendar} />;
}
function CalendarForm({ initial }: { initial: Calendar }) {
  const toast = useToast();
  const client = useQueryClient();
  const [c, setC] = useState(initial);
  const [day, setDay] = useState('');
  const save = useMutation({ mutationFn: () => api<{ calendar: Calendar }>('identity', '/company/calendar', { method: 'PUT', body: c }),
    onSuccess: ({ calendar }) => { client.setQueryData<Company>(['company'], (old) => old && { ...old, calendar }); setC(calendar); toast('Đã lưu lịch làm việc'); },
  });
  const time = (k: 'start' | 'end' | 'breakStart' | 'breakEnd', label: string) => <TextInput type="time" label={label} required value={c[k] ?? ''} onChange={(e) => setC({ ...c, [k]: e.target.value })} />;
  return (
    <form className="sheet max-w-2xl space-y-5 p-5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <p className="text-muted">Thời hạn của các bước được tính theo giờ làm việc này. Việc đang mở giữ nguyên thời hạn cũ.</p>
      <ErrorNote error={save.error} />
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Ngày làm việc</legend>
        <div className="flex flex-wrap gap-2">
          {['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'].map((label, i) => {
            const on = c.days.includes(i + 1);
            return <label key={label} className={cx('flex min-h-11 items-center rounded-md border px-3 font-medium focus-within:outline-2 focus-within:outline-pen', on ? 'border-pen bg-pen-soft text-pen-dark' : 'border-line text-muted')}><input type="checkbox" className="sr-only" checked={on} onChange={() => setC({ ...c, days: on ? c.days.filter((d) => d !== i + 1) : [...c.days, i + 1].sort() })} />{label}</label>;
          })}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">{time('start', 'Bắt đầu')}{time('end', 'Kết thúc')}</div>
      <Check label="Có nghỉ trưa" checked={c.breakStart !== null} onChange={(e) => setC({ ...c, breakStart: e.target.checked ? '12:00' : null, breakEnd: e.target.checked ? '13:00' : null })} />
      {c.breakStart !== null && <div className="grid gap-4 sm:grid-cols-2">{time('breakStart', 'Nghỉ từ')}{time('breakEnd', 'Nghỉ đến')}</div>}
      <div>
        <div className="flex items-end gap-2"><div className="flex-1"><TextInput type="date" label="Ngày nghỉ lễ" value={day} onChange={(e) => setDay(e.target.value)} /></div><Button disabled={!day} onClick={() => { setC({ ...c, holidays: [...new Set([...c.holidays, day])].sort() }); setDay(''); }}>Thêm ngày</Button></div>
        <ul className="mt-3 flex flex-wrap gap-2 empty:hidden">{c.holidays.map((h) => <li key={h} className="flex items-center rounded-md bg-desk pl-3">{formatDate(h)}<button type="button" aria-label={`Bỏ ngày ${formatDate(h)}`} className="grid size-9 place-items-center text-lg text-muted" onClick={() => setC({ ...c, holidays: c.holidays.filter((x) => x !== h) })}>×</button></li>)}</ul>
      </div>
      <Button type="submit" tone="primary" busy={save.isPending}>Lưu lịch làm việc</Button>
    </form>
  );
}

export function AccountPage() {
  const { me } = useSession();
  const client = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (body: object) => api('identity', '/me', { method: 'PATCH', body }),
    onSuccess: () => { toast('Đã lưu'); client.invalidateQueries({ queryKey: ['me'] }); },
  });
  const pass = useMutation({ mutationFn: (body: object) => api('identity', '/me', { method: 'PATCH', body }), onSuccess: () => toast('Đã đổi mật khẩu. Các thiết bị khác bị đăng xuất.') });
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <PageHead title="Tài khoản của tôi" sub={me.email} />
      <form className="sheet space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); save.mutate({ name: new FormData(e.currentTarget).get('name') }); }}>
        <ErrorNote error={save.error} />
        <TextInput name="name" label="Họ tên" required defaultValue={me.name} maxLength={100} />
        <Button type="submit" tone="primary" busy={save.isPending}>Lưu họ tên</Button>
      </form>
      <SignatureSection />
      <DelegationSection />
      <form className="sheet space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; pass.mutate(Object.fromEntries(new FormData(form)), { onSuccess: () => form.reset() }); }}>
        <h2>Đổi mật khẩu</h2>
        <ErrorNote error={pass.error} />
        <TextInput name="currentPassword" type="password" label="Mật khẩu hiện tại" required autoComplete="current-password" />
        <TextInput name="newPassword" type="password" label="Mật khẩu mới" required minLength={8} autoComplete="new-password" hint="Ít nhất 8 ký tự." />
        <Button type="submit" tone="primary" busy={pass.isPending}>Đổi mật khẩu</Button>
      </form>
    </div>
  );
}
