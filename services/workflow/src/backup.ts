// Sao lưu và khôi phục.
//   backup.ts once                  sao lưu ngay
//   backup.ts schedule              chạy nền, sao lưu lúc 2 giờ sáng giờ Việt Nam
//   backup.ts restore <tệp .dump>   khôi phục cơ sở dữ liệu và các tệp còn thiếu (dừng các service trước)
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const run = promisify(execFile);
const dir = process.env.BACKUP_DIR_INSIDE ?? '/backups';
const filesDir = join(dir, 'files');
const KEEP_DAYS = 14;
/** Ghi lúc sao lưu thành công gần nhất; kiểm tra sức khỏe của container dựa vào tệp này. */
const marker = join(dir, '.last-success');
const Bucket = process.env.S3_BUCKET!;
const db = process.env.ADMIN_DATABASE_URL!;
const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT, region: 'us-east-1', forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY!, secretAccessKey: process.env.S3_SECRET_KEY! },
});
const exists = (p: string) => stat(p).then((s) => s, () => null);

async function* objects() {
  let token: string | undefined;
  do {
    const r = await s3.send(new ListObjectsV2Command({ Bucket, ContinuationToken: token }));
    for (const o of r.Contents ?? []) if (/^[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(o.Key ?? '')) yield { key: o.Key!, size: o.Size ?? 0 };
    token = r.NextContinuationToken;
  } while (token);
}
async function* walk(root: string): AsyncGenerator<string> {
  for (const tenant of await readdir(root).catch(() => [])) for (const f of await readdir(join(root, tenant))) yield `${tenant}/${f}`;
}

async function backup() {
  await mkdir(filesDir, { recursive: true });
  // Sao lưu dữ liệu trước, tệp sau: mọi tệp được nhắc tới trong bản dữ liệu đều đã có trong kho.
  const name = `db-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.dump`;
  const part = join(dir, `${name}.part`);
  await run('pg_dump', ['--format=custom', `--file=${part}`, db]);
  await run('pg_restore', ['--list', part]); // bản hỏng thì báo lỗi ngay
  await rename(part, join(dir, name));

  let copied = 0;
  const live = new Set<string>();
  for await (const o of objects()) {
    live.add(o.key);
    const to = join(filesDir, o.key);
    if ((await exists(to))?.size === o.size) {
      await utimes(to, new Date(), new Date());
      continue;
    }
    await mkdir(dirname(to), { recursive: true });
    const body = (await s3.send(new GetObjectCommand({ Bucket, Key: o.key }))).Body as Readable;
    await pipeline(body, createWriteStream(`${to}.part`));
    await rename(`${to}.part`, to);
    copied++;
  }

  const limit = Date.now() - KEEP_DAYS * 86_400_000;
  const dumps = (await readdir(dir)).filter((f) => /^db-.*\.dump$/.test(f)).sort();
  // Luôn giữ bản mới nhất, kể cả khi đồng hồ máy chủ sai.
  for (const f of dumps.slice(0, -1)) if ((await stat(join(dir, f))).mtimeMs < limit) await rm(join(dir, f));
  for await (const key of walk(filesDir)) if (!live.has(key) && (await stat(join(filesDir, key))).mtimeMs < limit) await rm(join(filesDir, key));
  await writeFile(marker, new Date().toISOString());
  console.log(`[sao lưu] ${name}, ${live.size} tệp (${copied} tệp mới)`);
}

async function restore(file: string) {
  if (!(await exists(file))) throw new Error(`Không có tệp ${file}`);
  await run('pg_restore', ['--clean', '--if-exists', '--exit-on-error', '--single-transaction', `--dbname=${db}`, file]);
  let uploaded = 0;
  for await (const key of walk(filesDir)) {
    if (key.endsWith('.part')) continue;
    const there = await s3.send(new HeadObjectCommand({ Bucket, Key: key })).then(() => true, () => false);
    if (there) continue;
    await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: await readFile(join(filesDir, key)) }));
    uploaded++;
  }
  console.log(`[khôi phục] xong dữ liệu từ ${file}, đưa lại ${uploaded} tệp`);
}

const [command, arg] = process.argv.slice(2);
if (command === 'once') await backup();
else if (command === 'restore' && arg) await restore(arg);
else if (command === 'schedule') {
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => process.exit(0));
  // Không ghi được thì dừng hẳn để lỗi hiện ngay trong "docker compose ps".
  await writeFile(join(dir, '.write-test'), '');
  await rm(join(dir, '.write-test'));
  // Máy chủ mới hoặc vừa tắt lâu: sao lưu ngay, không chờ tới đêm.
  if (Date.now() - ((await exists(marker))?.mtimeMs ?? 0) > 26 * 3600_000) await backup().catch((e: Error) => console.error('[sao lưu] LỖI:', e.message));
  console.log('[sao lưu] chờ tới 2 giờ sáng hằng ngày');
  for (;;) {
    const vn = new Date(Date.now() + 7 * 3600_000);
    const next = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate() + (vn.getUTCHours() >= 2 ? 1 : 0), 2) - 7 * 3600_000;
    await new Promise((r) => setTimeout(r, next - Date.now() + 1000));
    await backup().catch((e: Error) => console.error('[sao lưu] LỖI:', e.message));
  }
} else {
  console.log('Cách dùng: backup.ts once | schedule | restore <tệp>');
  process.exitCode = 1;
}
