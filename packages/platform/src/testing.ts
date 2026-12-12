import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { Db } from './db';
import { migrate } from './migrate';

export interface TestDb {
  db: Db;
  url: string;
  drop(): Promise<void>;
}

/** Tạo một cơ sở dữ liệu trống riêng cho mỗi tệp kiểm thử, dùng đúng vai trò hạn chế quyền như khi chạy thật. */
export async function createTestDb(schema: string, dir: string): Promise<TestDb> {
  const admin = new URL(process.env.ADMIN_DATABASE_URL!);
  const name = `ew_test_${randomBytes(5).toString('hex')}`;
  const root = new pg.Client({ connectionString: admin.href });
  await root.connect();
  await root.query(`CREATE DATABASE ${name}`);
  const target = new URL(admin.href);
  target.pathname = `/${name}`;
  const role = `${schema}_app`;
  // Vai trò dùng chung với môi trường phát triển nên giữ nguyên mật khẩu trong .env.
  const password = process.env[`${schema.toUpperCase()}_DB_PASSWORD`] ?? 'test';
  await migrate(target.href, [{ schema, role, password, dir }]);
  const url = new URL(target.href);
  url.username = role;
  url.password = password;
  const db = new Db(url.href, 8);
  return {
    db,
    url: url.href,
    async drop() {
      await db.close();
      await root.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await root.end();
    },
  };
}

export async function waitFor(check: () => boolean | Promise<boolean>, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Chờ quá lâu');
}
