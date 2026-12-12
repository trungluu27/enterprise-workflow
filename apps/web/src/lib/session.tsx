'use client';
import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { api } from './api';
import type { Me, OrgInfo } from './types';

interface Session {
  me: Me;
  org: OrgInfo;
  /** Tên người theo mã; "Bạn" nếu là chính mình. */
  name: (id: string | null | undefined) => string;
}
const SessionContext = createContext<Session | null>(null);
export const useSession = () => {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession phải nằm trong trang đã đăng nhập');
  return s;
};

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api<Me>('identity', '/me'), staleTime: 60_000 });
// Vừa đăng ký xong, danh bạ bên service Quy trình có thể chậm vài giây nên cho thử lại.
export const useOrg = (enabled: boolean) =>
  useQuery({ queryKey: ['org'], queryFn: () => api<OrgInfo>('workflow', '/org'), staleTime: 30_000, enabled, retry: 8, retryDelay: 700 });

export function SessionProvider({ me, org, children }: { me: Me; org: OrgInfo; children: ReactNode }) {
  const value = useMemo<Session>(() => {
    const names = new Map(org.users.map((u) => [u.id, u.name]));
    return { me, org, name: (id) => (!id ? 'Hệ thống' : id === me.id ? 'Bạn' : (names.get(id) ?? 'Người đã rời công ty')) };
  }, [me, org]);
  return <SessionContext value={value}>{children}</SessionContext>;
}
