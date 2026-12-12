import { Suspense } from 'react';
import { LoginForm } from '@/ui/auth-forms';

export const metadata = { title: 'Đăng nhập' };
export default function Page() {
  return <Suspense><LoginForm /></Suspense>;
}
