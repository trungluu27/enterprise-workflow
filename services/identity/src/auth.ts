import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { defaultCalendar } from '@ew/engine';
import { AppError, CurrentUser, Db, invalid, parse, Public, signAccess, type AuthUser, type Tx } from '@ew/platform';
import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';
import { emitCompany, emitUser, publicUser, type UserRow } from './model';

export const email = z
  .string()
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.email('Email không hợp lệ.').max(200));
export const personName = z.string().trim().min(1, 'Hãy nhập họ tên.').max(100, 'Họ tên quá dài.');
const password = z.string().min(8, 'Mật khẩu cần ít nhất 8 ký tự.').max(200, 'Mật khẩu quá dài.');
const token = z.string().min(1).max(200);

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const isDuplicate = (e: unknown) => (e as { code?: string }).code === '23505';
export const emailTaken = () => new AppError(409, 'EMAIL_TAKEN', 'Email này đã được dùng.');
export { isDuplicate };

export async function createLink(c: Tx, u: { id: string; tenantId: string }, kind: 'invite' | 'reset') {
  const value = randomBytes(32).toString('base64url');
  // Đường dẫn mới thay thế mọi đường dẫn cũ cùng loại.
  await c.query('UPDATE links SET used_at = now() WHERE user_id = $1 AND kind = $2 AND used_at IS NULL', [u.id, kind]);
  await c.query(`INSERT INTO links (token_hash, tenant_id, user_id, kind, expires_at) VALUES ($1, $2, $3, $4, now() + $5::interval)`, [
    sha(value), u.tenantId, u.id, kind, kind === 'invite' ? '7 days' : '24 hours',
  ]);
  return value;
}

async function issue(c: Tx, u: UserRow, family = randomUUID()) {
  const refreshToken = randomBytes(32).toString('base64url');
  await c.query(`INSERT INTO refresh_tokens (token_hash, tenant_id, user_id, family, expires_at) VALUES ($1, $2, $3, $4, now() + interval '30 days')`, [
    sha(refreshToken), u.tenant_id, u.id, family,
  ]);
  const accessToken = await signAccess({ userId: u.id, tenantId: u.tenant_id, role: u.role });
  return { accessToken, refreshToken };
}

const badLink = () => new AppError(400, 'LINK_INVALID', 'Đường dẫn đã hết hạn hoặc đã được dùng. Hãy nhờ Quản trị tạo đường dẫn mới.');
// Băm giả để thời gian trả lời không tiết lộ email có tồn tại hay không.
const dummy = hash('khong-phai-mat-khau');

@Controller()
export class AuthController {
  constructor(@Inject(Db) private db: Db) {}

  @Public()
  @Post('auth/register')
  async register(@Body() body: unknown) {
    const b = parse(z.object({ company: z.string().trim().min(1, 'Hãy nhập tên công ty.').max(200), name: personName, email, password }), body);
    const id = randomUUID();
    const passwordHash = await hash(b.password);
    try {
      return await this.db.tenant(id, async (c) => {
        await c.query('INSERT INTO companies (id, name, calendar) VALUES ($1, $2, $3)', [id, b.company, JSON.stringify(defaultCalendar)]);
        const { rows } = await c.query<UserRow>(
          `INSERT INTO users (tenant_id, email, name, password_hash, role, status, joined_at) VALUES ($1, $2, $3, $4, 'admin', 'active', now()) RETURNING *`,
          [id, b.email, b.name, passwordHash],
        );
        await emitCompany(c, id);
        await emitUser(c, rows[0]!);
        return issue(c, rows[0]!);
      });
    } catch (e) {
      throw isDuplicate(e) ? emailTaken() : e;
    }
  }

  @Public()
  @HttpCode(200)
  @Post('auth/login')
  async login(@Body() body: unknown, @Headers('x-client-ip') ip?: string) {
    const b = parse(z.object({ email, password: z.string().max(200) }), body);
    const keys = [`email:${b.email}`, ...(ip ? [`ip:${ip}`] : [])];
    const row = await this.db.system(async (c) => {
      const { rows } = await c.query(`SELECT key, count(*)::int n FROM login_failures WHERE key = ANY($1) AND at > now() - interval '15 minutes' GROUP BY key`, [keys]);
      if (rows.some((r) => r.n >= (r.key.startsWith('ip:') ? 100 : 10))) {
        throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Bạn đã thử sai quá nhiều lần. Hãy đợi 15 phút rồi thử lại.');
      }
      return (await c.query<UserRow>('SELECT * FROM users WHERE email = $1', [b.email])).rows[0];
    });
    const ok = await verify(row?.password_hash ?? (await dummy), b.password);
    if (!row || !ok || row.status !== 'active') {
      await this.db.system(async (c) => {
        await c.query('INSERT INTO login_failures (key) SELECT unnest($1::text[])', [keys]);
        await c.query("DELETE FROM login_failures WHERE at < now() - interval '1 day'");
      });
      throw new AppError(401, 'BAD_CREDENTIALS', 'Email hoặc mật khẩu không đúng.');
    }
    return this.db.tenant(row.tenant_id, async (c) => {
      await c.query('DELETE FROM login_failures WHERE key = $1', [keys[0]]);
      return issue(c, row);
    });
  }

  @Public()
  @HttpCode(200)
  @Post('auth/refresh')
  async refresh(@Body() body: unknown) {
    const b = parse(z.object({ refreshToken: token }), body);
    const out = await this.db.system(async (c) => {
      const t = (await c.query('SELECT *, rotated_at < now() - interval \'30 seconds\' AS reused FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE', [sha(b.refreshToken)])).rows[0];
      if (!t) return null;
      if (t.reused) {
        // Mã cũ xuất hiện lại sau khi đã đổi: có thể bị lấy cắp, thu hồi cả chuỗi.
        await c.query('DELETE FROM refresh_tokens WHERE family = $1', [t.family]);
        return null;
      }
      const u = (await c.query<UserRow>("SELECT * FROM users WHERE id = $1 AND status = 'active'", [t.user_id])).rows[0];
      if (!u || t.expires_at < new Date()) return null;
      await c.query('UPDATE refresh_tokens SET rotated_at = coalesce(rotated_at, now()) WHERE token_hash = $1', [t.token_hash]);
      await c.query('DELETE FROM refresh_tokens WHERE expires_at < now()');
      return issue(c, u, t.family);
    });
    if (!out) throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn.');
    return out;
  }

  @Public()
  @HttpCode(200)
  @Post('auth/logout')
  async logout(@Body() body: unknown) {
    const b = parse(z.object({ refreshToken: token }), body);
    await this.db.system((c) =>
      c.query('DELETE FROM refresh_tokens WHERE family IN (SELECT family FROM refresh_tokens WHERE token_hash = $1)', [sha(b.refreshToken)]),
    );
    return { ok: true };
  }

  @Public()
  @Get('auth/link/:token')
  async link(@Param('token') value: string) {
    return this.db.system(async (c) => {
      const { rows } = await c.query(
        `SELECT l.kind, u.email, u.name, co.name company FROM links l JOIN users u ON u.id = l.user_id JOIN companies co ON co.id = l.tenant_id
         WHERE l.token_hash = $1 AND l.used_at IS NULL AND l.expires_at > now() AND u.status <> 'locked'`,
        [sha(value)],
      );
      if (!rows[0]) throw badLink();
      return rows[0];
    });
  }

  @Public()
  @HttpCode(200)
  @Post('auth/accept-invite')
  accept(@Body() body: unknown) {
    const b = parse(z.object({ token, password, name: personName.optional() }), body);
    return this.useLink(b.token, 'invite', b.password, b.name);
  }

  @Public()
  @HttpCode(200)
  @Post('auth/reset-password')
  reset(@Body() body: unknown) {
    const b = parse(z.object({ token, password }), body);
    return this.useLink(b.token, 'reset', b.password);
  }

  private async useLink(value: string, kind: 'invite' | 'reset', newPassword: string, name?: string) {
    const passwordHash = await hash(newPassword);
    return this.db.system(async (c) => {
      const used = await c.query('UPDATE links SET used_at = now() WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now() RETURNING user_id', [sha(value), kind]);
      if (!used.rowCount) throw badLink();
      const { rows } = await c.query<UserRow>(
        `UPDATE users SET password_hash = $2, name = coalesce($3, name), status = 'active', joined_at = coalesce(joined_at, now()), version = version + 1
         WHERE id = $1 AND status = $4 RETURNING *`,
        [used.rows[0].user_id, passwordHash, name ?? null, kind === 'invite' ? 'pending' : 'active'],
      );
      const u = rows[0];
      if (!u) throw badLink();
      await c.query('DELETE FROM refresh_tokens WHERE user_id = $1', [u.id]);
      await c.query('DELETE FROM login_failures WHERE key = $1', [`email:${u.email}`]);
      await emitUser(c, u);
      return issue(c, u);
    });
  }

  @Get('me')
  async me(@CurrentUser() me: AuthUser) {
    return this.db.tenant(me.tenantId, async (c) => {
      const { rows } = await c.query('SELECT u.*, co.name company FROM users u JOIN companies co ON co.id = u.tenant_id WHERE u.id = $1', [me.userId]);
      if (!rows[0] || rows[0].status !== 'active') throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn.');
      return { ...publicUser(rows[0]), company: rows[0].company };
    });
  }

  @Patch('me')
  async update(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ name: personName.optional(), currentPassword: z.string().max(200).optional(), newPassword: password.optional() }), body);
    return this.db.tenant(me.tenantId, async (c) => {
      const u = (await c.query<UserRow>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [me.userId])).rows[0]!;
      if (b.newPassword) {
        if (!u.password_hash || !(await verify(u.password_hash, b.currentPassword ?? ''))) throw invalid('Mật khẩu hiện tại không đúng.');
        await c.query('UPDATE users SET password_hash = $2 WHERE id = $1', [u.id, await hash(b.newPassword)]);
        await c.query('DELETE FROM refresh_tokens WHERE user_id = $1', [u.id]);
      }
      const { rows } = await c.query<UserRow>('UPDATE users SET name = coalesce($2, name), version = version + 1 WHERE id = $1 RETURNING *', [u.id, b.name ?? null]);
      await emitUser(c, rows[0]!);
      return { user: publicUser(rows[0]!), ...(b.newPassword ? await issue(c, rows[0]!) : {}) };
    });
  }
}
