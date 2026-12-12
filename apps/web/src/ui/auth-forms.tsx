'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { Button, ErrorNote, Loading, TextInput } from './kit';

/** Gửi form tới service Tài khoản rồi vào trang chính. */
function useEnter(path: string, next = '/') {
  const router = useRouter();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: object) => api('identity', path, { method: 'POST', body }),
    onSuccess: () => { client.clear(); router.replace(next); },
  });
}
const values = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
};
const Password = ({ name = 'password', label = 'Mật khẩu', fresh = false }) => {
  const [show, setShow] = useState(false);
  return (
    <TextInput
      name={name} required type={show ? 'text' : 'password'} minLength={fresh ? 8 : undefined} autoComplete={fresh ? 'new-password' : 'current-password'}
      label={<span className="flex justify-between">{label}<button type="button" className="text-pen" onClick={() => setShow(!show)}>{show ? 'Ẩn' : 'Hiện'}</button></span>}
      hint={fresh ? 'Ít nhất 8 ký tự.' : undefined}
    />
  );
};
const Form = ({ title, onSubmit, error, children, intro }: { title: string; intro?: ReactNode; onSubmit: (e: FormEvent<HTMLFormElement>) => void; error: unknown; children: ReactNode }) => (
  <form onSubmit={onSubmit} className="space-y-4">
    <div><h1>{title}</h1>{intro && <p className="mt-1 text-muted">{intro}</p>}</div>
    <ErrorNote error={error} />
    {children}
  </form>
);

export function LoginForm() {
  // Chỉ nhận đường dẫn trong trang này, tránh bị lợi dụng để chuyển sang trang khác.
  const raw = useSearchParams().get('tiep') ?? '/';
  const next = /^\/(?![/\\])/.test(raw) ? raw : '/';
  const m = useEnter('/auth/login', next);
  return (
    <Form title="Đăng nhập" error={m.error} onSubmit={(e) => m.mutate(values(e))}>
      <TextInput name="email" type="email" label="Email" required autoComplete="username" autoFocus />
      <Password />
      <Button type="submit" tone="primary" busy={m.isPending} className="w-full">Đăng nhập</Button>
      <p className="text-sm text-muted">Quên mật khẩu? Hãy nhờ Quản trị của công ty gửi đường dẫn đặt lại.</p>
      <p className="text-sm">Công ty chưa dùng? <Link href="/dang-ky" className="link">Đăng ký công ty</Link></p>
    </Form>
  );
}

export function RegisterForm() {
  const m = useEnter('/auth/register');
  return (
    <Form title="Đăng ký công ty" intro="Bạn sẽ là Quản trị đầu tiên. Sau đó bạn mời đồng nghiệp bằng đường dẫn." error={m.error} onSubmit={(e) => m.mutate(values(e))}>
      <TextInput name="company" label="Tên công ty" required maxLength={200} autoComplete="organization" autoFocus />
      <TextInput name="name" label="Họ tên của bạn" required maxLength={100} autoComplete="name" />
      <TextInput name="email" type="email" label="Email" required autoComplete="username" hint="Dùng để đăng nhập." />
      <Password fresh />
      <Button type="submit" tone="primary" busy={m.isPending} className="w-full">Đăng ký</Button>
      <p className="text-sm">Đã có tài khoản? <Link href="/dang-nhap" className="link">Đăng nhập</Link></p>
    </Form>
  );
}

export function LinkForm({ token, kind }: { token: string; kind: 'invite' | 'reset' }) {
  const info = useQuery({ queryKey: ['link', token], queryFn: () => api<{ kind: string; email: string; name: string; company: string }>('identity', `/auth/link/${encodeURIComponent(token)}`), retry: false, staleTime: Infinity });
  const m = useEnter(kind === 'invite' ? '/auth/accept-invite' : '/auth/reset-password');
  if (info.isLoading) return <Loading />;
  if (!info.data || info.data.kind !== kind) {
    return (
      <div className="space-y-4">
        <h1>Đường dẫn không dùng được</h1>
        <p className="text-muted">Đường dẫn đã hết hạn hoặc đã được dùng. Hãy nhờ Quản trị tạo đường dẫn mới.</p>
        <Link href="/dang-nhap" className="link">Về trang đăng nhập</Link>
      </div>
    );
  }
  const { company, email, name } = info.data;
  return kind === 'invite' ? (
    <Form title={`Tham gia ${company}`} intro={`Bạn đăng nhập bằng email ${email}.`} error={m.error} onSubmit={(e) => m.mutate({ token, ...values(e) })}>
      <input type="hidden" autoComplete="username" value={email} readOnly />
      <TextInput name="name" label="Họ tên" defaultValue={name} required maxLength={100} autoComplete="name" />
      <Password fresh label="Đặt mật khẩu" />
      <Button type="submit" tone="primary" busy={m.isPending} className="w-full">Tham gia</Button>
    </Form>
  ) : (
    <Form title="Đặt lại mật khẩu" intro={`Cho tài khoản ${email}. Mọi thiết bị đang đăng nhập sẽ bị đăng xuất.`} error={m.error} onSubmit={(e) => m.mutate({ token, ...values(e) })}>
      <input type="hidden" autoComplete="username" value={email} readOnly />
      <Password fresh label="Mật khẩu mới" />
      <Button type="submit" tone="primary" busy={m.isPending} className="w-full">Lưu mật khẩu mới</Button>
    </Form>
  );
}
