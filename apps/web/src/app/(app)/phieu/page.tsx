import { Suspense } from 'react';
import { TicketListPage } from '@/ui/tickets';

export const metadata = { title: 'Phiếu' };
export default function Page() {
  return <Suspense><TicketListPage /></Suspense>;
}
