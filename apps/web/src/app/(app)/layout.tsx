import type { ReactNode } from 'react';
import { Shell } from '@/ui/shell';

export default function AppLayout({ children }: { children: ReactNode }) {
  return <Shell>{children}</Shell>;
}
