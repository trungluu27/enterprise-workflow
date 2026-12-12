// Tạo vai trò, schema và cập nhật cấu trúc dữ liệu cho cả ba service.
import { resolve } from 'node:path';
import { migrate } from '../packages/platform/src/migrate';

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Thiếu biến môi trường ${k}`);
  return v;
};
await migrate(
  env('ADMIN_DATABASE_URL'),
  ['identity', 'workflow', 'worker'].map((schema) => ({
    schema,
    role: `${schema}_app`,
    password: env(`${schema.toUpperCase()}_DB_PASSWORD`),
    dir: resolve(import.meta.dirname, `../services/${schema}/migrations`),
  })),
);
console.log('[migrate] xong');
