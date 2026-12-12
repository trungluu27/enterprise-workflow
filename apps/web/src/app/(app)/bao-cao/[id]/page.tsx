import { WorkReportPage } from '@/ui/work-reports';

export const metadata = { title: 'Báo cáo công việc' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <WorkReportPage id={(await params).id} />;
}
