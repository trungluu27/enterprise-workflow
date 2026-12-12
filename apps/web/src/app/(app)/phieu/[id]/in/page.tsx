import { PrintPage } from '@/ui/print';

export const metadata = { title: 'In phiếu' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <PrintPage id={(await params).id} />;
}
