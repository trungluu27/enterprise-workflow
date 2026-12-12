import { TicketPage } from '@/ui/ticket-detail';

export const metadata = { title: 'Phiếu' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <TicketPage id={(await params).id} />;
}
