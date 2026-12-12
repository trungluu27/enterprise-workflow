'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import { SessionProvider, useMe, useOrg, useSession } from '@/lib/session';
import { ago } from '@/lib/time';
import type { Notification } from '@/lib/types';
import { APP_NAME } from './brand';
import { Button, cx, ErrorNote, Loading, LinkButton } from './kit';

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const me = useMe();
  const org = useOrg(!!me.data);
  const out = [me.error, org.error].some((e) => e instanceof ApiError && e.status === 401);
  useEffect(() => {
    if (out) router.replace(`/dang-nhap?tiep=${encodeURIComponent(path)}`);
  }, [out, path, router]);

  if (me.data && org.data) {
    return (
      <SessionProvider me={me.data} org={org.data}>
        <Frame>{children}</Frame>
      </SessionProvider>
    );
  }
  const error = !out && (me.error ?? org.error);
  return (
    <main className="mx-auto max-w-md p-6">
      {error ? <ErrorNote error={error} action={<Button small onClick={() => { me.refetch(); if (me.data) org.refetch(); }}>Thử lại</Button>} /> : <Loading />}
    </main>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const { me, org } = useSession();
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [path]);
  const designs = me.role !== 'member';
  const leads = designs || org.departments.some((d) => d.headId === me.id) || org.users.some((u) => u.managerId === me.id);
  const items = [
    { href: '/', label: 'Việc của tôi', on: path === '/' },
    { href: '/phieu', label: 'Phiếu', on: path.startsWith('/phieu') },
    { href: '/bao-cao', label: 'Báo cáo', on: path.startsWith('/bao-cao') },
    ...(leads ? [{ href: '/thong-ke', label: 'Thống kê', on: path.startsWith('/thong-ke') }] : []),
    ...(designs ? [{ href: '/dang-tac', label: 'Đang tắc ở đâu', on: path.startsWith('/dang-tac') }, { href: '/quy-trinh', label: 'Quy trình', on: path.startsWith('/quy-trinh') }] : []),
    ...(me.role === 'admin' ? [{ href: '/cong-ty', label: 'Công ty', on: path.startsWith('/cong-ty') }] : []),
  ];
  const link = (i: (typeof items)[number]) => (
    <Link
      key={i.href}
      href={i.href}
      aria-current={i.on ? 'page' : undefined}
      className={cx('rounded-md px-3 py-2 font-medium whitespace-nowrap', i.on ? 'bg-pen-soft text-pen-dark' : 'text-muted hover:bg-desk hover:text-ink')}
    >
      {i.label}
    </Link>
  );
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#noi-dung" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-paper focus:p-3">Tới nội dung chính</a>
      <header className="no-print sticky top-0 z-30 border-b border-line bg-paper">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:px-5">
          <button type="button" aria-label="Mở menu" aria-expanded={menu} onClick={() => setMenu(!menu)} className="grid size-10 place-items-center rounded-md hover:bg-desk lg:hidden">
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
          <Link href="/" className="mr-3 text-lg font-bold tracking-tight text-pen">{APP_NAME}</Link>
          <nav aria-label="Chính" className="hidden gap-1 lg:flex">{items.map(link)}</nav>
          <div className="ml-auto flex items-center gap-1">
            <LinkButton href="/phieu/moi" tone="primary" small>Tạo phiếu</LinkButton>
            <Bell />
            <Account />
          </div>
        </div>
        {menu && <nav aria-label="Chính" className="flex flex-col gap-1 border-t border-line p-3 lg:hidden">{items.map(link)}</nav>}
      </header>
      <main id="noi-dung" className="mx-auto w-full max-w-7xl flex-1 px-3 py-5 sm:px-5 sm:py-7">{children}</main>
    </div>
  );
}

/** Đóng khi bấm ra ngoài hoặc nhấn Esc. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return { open, setOpen, ref };
}

function Account() {
  const { me } = useSession();
  const client = useQueryClient();
  const router = useRouter();
  const { open, setOpen, ref } = usePopover();
  const logout = async () => {
    await api('identity', '/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    client.clear();
    router.replace('/dang-nhap');
  };
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={`Tài khoản ${me.name}`} aria-expanded={open} onClick={() => setOpen(!open)} className="grid size-10 place-items-center rounded-full hover:bg-desk">
        <span className="grid size-8 place-items-center rounded-full bg-ink text-sm font-semibold text-white">{me.name.trim().split(/\s+/).at(-1)?.[0]?.toUpperCase()}</span>
      </button>
      {open && (
        <div className="absolute right-0 mt-1 w-64 rounded-lg border border-line bg-paper p-2 shadow-xl">
          <div className="px-3 py-2"><p className="truncate font-medium">{me.name}</p><p className="truncate text-sm text-muted">{me.company}</p></div>
          <Link href="/tai-khoan" onClick={() => setOpen(false)} className="block rounded-md px-3 py-2 hover:bg-desk">Tài khoản của tôi</Link>
          <button type="button" onClick={logout} className="w-full rounded-md px-3 py-2 text-left hover:bg-desk">Đăng xuất</button>
        </div>
      )}
    </div>
  );
}

function Bell() {
  const client = useQueryClient();
  const router = useRouter();
  const { open, setOpen, ref } = usePopover();
  const unread = useQuery({ queryKey: ['unread'], queryFn: () => api<{ count: number }>('worker', '/notifications/unread'), refetchInterval: 30_000, refetchOnWindowFocus: 'always' });
  const list = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ items: Notification[] }>('worker', '/notifications'), enabled: open, staleTime: 0, refetchInterval: 10_000 });
  const count = unread.data?.count ?? 0;

  // Có thông báo mới thường đồng nghĩa có việc mới: làm mới các danh sách đang mở.
  const before = useRef(count);
  useEffect(() => {
    if (count > before.current) {
      client.invalidateQueries({ queryKey: ['home'] });
      client.invalidateQueries({ queryKey: ['ticket'] });
    }
    before.current = count;
  }, [count, client]);

  useEffect(() => {
    const apply = () => {
      const plain = document.title.replace(/^\(\d+\+?\) /, '');
      const want = count ? `(${count > 99 ? '99+' : count}) ${plain}` : plain;
      if (document.title !== want) document.title = want;
    };
    apply();
    const watch = new MutationObserver(apply);
    const title = document.querySelector('title');
    if (title) watch.observe(title, { childList: true });
    return () => watch.disconnect();
  }, [count]);

  const read = useMutation({
    mutationFn: (body: { ids?: number[]; all?: boolean }) => api('worker', '/notifications/read', { method: 'POST', body }),
    onSuccess: () => { client.invalidateQueries({ queryKey: ['unread'] }); client.invalidateQueries({ queryKey: ['notifications'] }); },
  });
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={count ? `Thông báo, ${count} chưa đọc` : 'Thông báo'} aria-expanded={open} onClick={() => setOpen(!open)} className="relative grid size-10 place-items-center rounded-md hover:bg-desk">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9a6 6 0 1 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20h4" /></svg>
        {count > 0 && <span className="absolute top-0.5 right-0 min-w-5 rounded-full bg-stamp px-1 text-center text-xs font-semibold text-white">{count > 99 ? '99+' : count}</span>}
      </button>
      {open && (
        <div className="fixed inset-x-2 top-14 z-40 mt-1 max-h-[75dvh] overflow-auto rounded-lg border border-line bg-paper shadow-xl sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:w-96">
          <div className="sticky top-0 flex items-center justify-between border-b border-line bg-paper px-4 py-2">
            <h2>Thông báo</h2>
            {count > 0 && <Button tone="quiet" small busy={read.isPending} onClick={() => read.mutate({ all: true })}>Đọc hết</Button>}
          </div>
          {list.isLoading && <div className="px-4"><Loading /></div>}
          {list.error && <div className="p-3"><ErrorNote error={list.error} /></div>}
          {list.data?.items.length === 0 && <p className="px-4 py-8 text-center text-muted">Chưa có thông báo nào.</p>}
          <ul>
            {list.data?.items.map((n) => (
              <li key={n.id} className="border-b border-line last:border-0">
                <button
                  type="button"
                  onClick={() => { if (!n.read) read.mutate({ ids: [n.id] }); setOpen(false); router.push(n.link); }}
                  className={cx('block w-full px-4 py-3 text-left hover:bg-desk', !n.read && 'bg-pen-soft/60')}
                >
                  <span className={cx('block', ['overdue', 'escalated', 'rejected', 'report_missed', 'report_missing'].includes(n.type) && 'text-stamp', !n.read && 'font-medium')}>{n.body}</span>
                  <span className="block truncate text-sm text-muted">{n.title}</span>
                  <span className="text-sm text-muted">{ago(n.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
