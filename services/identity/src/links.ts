import { createHash, randomBytes } from 'node:crypto';
import { AppError, type Tx } from '@ew/platform';
import { z } from 'zod';

export const email = z
  .string()
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.email('Email không hợp lệ.').max(200));
export const personName = z.string().trim().min(1, 'Hãy nhập họ tên.').max(100, 'Họ tên quá dài.');
export const password = z.string().min(8, 'Mật khẩu cần ít nhất 8 ký tự.').max(200, 'Mật khẩu quá dài.');
export const token = z.string().min(1).max(200);

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const isDuplicate = (e: unknown) => (e as { code?: string }).code === '23505';
export const emailTaken = () => new AppError(409, 'EMAIL_TAKEN', 'Email này đã được dùng.');

export async function createLink(c: Tx, u: { id: string; tenantId: string }, kind: 'invite' | 'reset') {
  const value = randomBytes(32).toString('base64url');
  // Đường dẫn mới thay thế mọi đường dẫn cũ cùng loại.
  await c.query('UPDATE links SET used_at = now() WHERE user_id = $1 AND kind = $2 AND used_at IS NULL', [u.id, kind]);
  await c.query(`INSERT INTO links (token_hash, tenant_id, user_id, kind, expires_at) VALUES ($1, $2, $3, $4, now() + $5::interval)`, [
    sha(value), u.tenantId, u.id, kind, kind === 'invite' ? '7 days' : '24 hours',
  ]);
  return value;
}
