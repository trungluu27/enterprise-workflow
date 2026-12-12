import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { APP_NAME } from '@/ui/brand';
import { Providers } from '@/ui/providers';

export const metadata: Metadata = { title: { default: APP_NAME, template: `%s | ${APP_NAME}` }, description: 'Đề xuất, duyệt và theo dõi công việc nhiều bước cho doanh nghiệp nhỏ.' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#ffffff' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="vi"><body><Providers>{children}</Providers></body></html>;
}
