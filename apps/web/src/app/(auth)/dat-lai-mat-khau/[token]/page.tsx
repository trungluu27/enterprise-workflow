import { LinkForm } from '@/ui/auth-forms';

export const metadata = { title: 'Đặt lại mật khẩu', referrer: 'no-referrer' as const };
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <LinkForm token={(await params).token} kind="reset" />;
}
