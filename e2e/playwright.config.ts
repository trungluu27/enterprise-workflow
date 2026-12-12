import { defineConfig } from '@playwright/test';

// Dùng Chrome có sẵn trên máy, không tải trình duyệt riêng.
export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'list',
  use: { ignoreHTTPSErrors: true, baseURL: process.env.E2E_URL ?? 'http://localhost:4000', channel: 'chrome', locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'máy tính', use: { viewport: { width: 1360, height: 860 } } },
    { name: 'điện thoại', use: { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true } },
  ],
});
