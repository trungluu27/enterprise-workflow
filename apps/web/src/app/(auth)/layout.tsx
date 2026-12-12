import type { ReactNode } from 'react';
import { APP_NAME } from '@/ui/brand';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10">
      <p className="mb-5 text-2xl font-bold tracking-tight text-pen">{APP_NAME}</p>
      <div className="sheet p-5 sm:p-7">{children}</div>
    </main>
  );
}
