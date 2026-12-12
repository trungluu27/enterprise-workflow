// Tạo .env cho máy phát triển với mật khẩu ngẫu nhiên. Không ghi đè file đã có.
import { existsSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync, randomBytes } from 'node:crypto';

if (existsSync('.env')) {
  console.log('.env đã có, giữ nguyên.');
  process.exit(0);
}
const secret = () => randomBytes(24).toString('hex');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const b64 = (s) => Buffer.from(s).toString('base64');
const pg = secret();
const pw = { identity: secret(), workflow: secret(), worker: secret() };
const url = (user, pass) => `postgres://${user}:${pass}@127.0.0.1:55432/workflow`;
writeFileSync('.env', `# Tự sinh bởi pnpm setup. Không commit.
POSTGRES_PASSWORD=${pg}
ADMIN_DATABASE_URL=${url('postgres', pg)}
IDENTITY_DB_PASSWORD=${pw.identity}
WORKFLOW_DB_PASSWORD=${pw.workflow}
WORKER_DB_PASSWORD=${pw.worker}
IDENTITY_DATABASE_URL=${url('identity_app', pw.identity)}
WORKFLOW_DATABASE_URL=${url('workflow_app', pw.workflow)}
WORKER_DATABASE_URL=${url('worker_app', pw.worker)}
REDIS_URL=redis://127.0.0.1:56379
S3_ENDPOINT=http://127.0.0.1:59000
S3_BUCKET=workflow
S3_ACCESS_KEY=dev${randomBytes(6).toString('hex')}
S3_SECRET_KEY=${secret()}
JWT_PRIVATE_KEY=${b64(privateKey.export({ type: 'pkcs8', format: 'pem' }))}
JWT_PUBLIC_KEY=${b64(publicKey.export({ type: 'spki', format: 'pem' }))}
FILE_TOKEN_SECRET=${secret()}
IDENTITY_URL=http://127.0.0.1:4101
WORKFLOW_URL=http://127.0.0.1:4102
WORKER_URL=http://127.0.0.1:4103
PUBLIC_URL=http://localhost:4000
`);
console.log('Đã tạo .env');
