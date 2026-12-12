// Tạo file cấu hình với mật khẩu ngẫu nhiên. Không ghi đè file đã có.
//   node scripts/make-env.mjs                        máy phát triển  -> .env
//   node scripts/make-env.mjs --domain app.cty.vn    máy chủ         -> .env.prod
import { existsSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync, randomBytes } from 'node:crypto';

const at = process.argv.indexOf('--domain');
const domain = at > 0 ? process.argv[at + 1] : undefined;
if (at > 0 && !/^[a-z0-9.-]+$/i.test(domain ?? '')) {
  console.error('Tên miền không hợp lệ.');
  process.exit(1);
}
const file = domain ? '.env.prod' : '.env';
const host = (dev, prod) => (domain ? prod : dev);
if (existsSync(file)) {
  console.log(`${file} đã có, giữ nguyên.`);
  process.exit(0);
}
const secret = () => randomBytes(24).toString('hex');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const b64 = (s) => Buffer.from(s).toString('base64');
const pg = secret();
const pw = { identity: secret(), workflow: secret(), worker: secret() };
const url = (user, pass) => `postgres://${user}:${pass}@${host('127.0.0.1:55432', 'postgres:5432')}/workflow`;
writeFileSync(file, `# Tự sinh, chứa mật khẩu. Không commit, cất một bản ở nơi an toàn.
POSTGRES_PASSWORD=${pg}
ADMIN_DATABASE_URL=${url('postgres', pg)}
IDENTITY_DB_PASSWORD=${pw.identity}
WORKFLOW_DB_PASSWORD=${pw.workflow}
WORKER_DB_PASSWORD=${pw.worker}
IDENTITY_DATABASE_URL=${url('identity_app', pw.identity)}
WORKFLOW_DATABASE_URL=${url('workflow_app', pw.workflow)}
WORKER_DATABASE_URL=${url('worker_app', pw.worker)}
REDIS_URL=${host('redis://127.0.0.1:56379', 'redis://redis:6379')}
S3_ENDPOINT=${host('http://127.0.0.1:59000', 'http://storage:8333')}
S3_BUCKET=workflow
S3_ACCESS_KEY=dev${randomBytes(6).toString('hex')}
S3_SECRET_KEY=${secret()}
JWT_PRIVATE_KEY=${b64(privateKey.export({ type: 'pkcs8', format: 'pem' }))}
JWT_PUBLIC_KEY=${b64(publicKey.export({ type: 'spki', format: 'pem' }))}
FILE_TOKEN_SECRET=${secret()}
IDENTITY_URL=${host('http://127.0.0.1:4101', 'http://identity:4101')}
WORKFLOW_URL=${host('http://127.0.0.1:4102', 'http://workflow:4102')}
WORKER_URL=${host('http://127.0.0.1:4103', 'http://worker:4103')}
PUBLIC_URL=${host('http://localhost:4000', `https://${domain}`)}
${domain ? `DOMAIN=${domain}\n` : ''}`, { mode: 0o600 });
console.log(`Đã tạo ${file}`);
