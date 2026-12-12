import { DesignerPage } from '@/ui/designer';

export const metadata = { title: 'Sửa quy trình' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <DesignerPage id={(await params).id} />;
}
