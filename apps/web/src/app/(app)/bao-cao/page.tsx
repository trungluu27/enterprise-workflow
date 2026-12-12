import { Suspense } from 'react';
import { WorkReportsPage } from '@/ui/work-reports';

export const metadata = { title: 'Báo cáo công việc' };
export default function Page() {
  return <Suspense><WorkReportsPage /></Suspense>;
}
