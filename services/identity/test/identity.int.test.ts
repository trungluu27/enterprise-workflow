import { resolve } from 'node:path';
import { createApp } from '@ew/platform';
import { createTestDb, type TestDb } from '@ew/platform/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { identityModule } from '../src/app';

let test: TestDb;
let app: Awaited<ReturnType<typeof createApp>>;
let base = '';
const owners = new Set<string>();

beforeAll(async () => {
  test = await createTestDb('identity', resolve(import.meta.dirname, '../migrations'));
  app = await createApp(identityModule({ db: test.db, ownsTemplates: async (_token, id) => owners.has(id) }));
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
afterAll(async () => {
  await app.close();
  await test.drop();
});

interface Res {
  status: number;
  body: any;
}
async function call(method: string, path: string, body?: unknown, token?: string): Promise<Res> {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
let n = 0;
const PASS = 'mat-khau-du-dai-1';
async function company() {
  const email = `admin${++n}@cty.vn`;
  const r = await call('POST', '/auth/register', { company: `Công ty ${n}`, name: 'Sếp', email, password: PASS });
  expect(r.status).toBe(201);
  const me = await call('GET', '/me', undefined, r.body.accessToken);
  return { token: r.body.accessToken as string, refresh: r.body.refreshToken as string, email, id: me.body.id as string };
}
async function member(token: string, p: object = {}) {
  const email = `nv${++n}@cty.vn`;
  const r = await call('POST', '/users', { name: `NV ${n}`, email, role: 'member', ...p }, token);
  expect(r.status).toBe(201);
  return { id: r.body.user.id as string, email, link: r.body.token as string };
}
async function joined(token: string, p: object = {}) {
  const m = await member(token, p);
  const r = await call('POST', '/auth/accept-invite', { token: m.link, password: PASS });
  expect(r.status).toBe(200);
  return { ...m, token: r.body.accessToken as string, refresh: r.body.refreshToken as string };
}
const events = (type: string) =>
  test.db.system(async (c) => (await c.query('SELECT payload FROM outbox WHERE type = $1 ORDER BY seq', [type])).rows.map((r) => r.payload));

describe('đăng ký và đăng nhập', () => {
  it('đăng ký tạo công ty, quản trị và phát sự kiện', async () => {
    const c = await company();
    const me = await call('GET', '/me', undefined, c.token);
    expect(me.body).toMatchObject({ role: 'admin', status: 'active', email: c.email });
    expect(await events('user.upserted')).toContainEqual(expect.objectContaining({ id: c.id, role: 'admin', version: 1 }));
    expect((await events('company.upserted')).length).toBeGreaterThan(0);
  });
  it('email trùng bị từ chối, không phân biệt hoa thường', async () => {
    const c = await company();
    const r = await call('POST', '/auth/register', { company: 'X', name: 'Y', email: ` ${c.email.toUpperCase()} `, password: PASS });
    expect([r.status, r.body.code]).toEqual([409, 'EMAIL_TAKEN']);
  });
  it('mật khẩu ngắn bị từ chối', async () => {
    expect((await call('POST', '/auth/register', { company: 'X', name: 'Y', email: 'a@b.vn', password: '1234567' })).status).toBe(400);
  });
  it('khóa thử sau 10 lần sai, kể cả khi lần sau đúng', async () => {
    const c = await company();
    for (let i = 0; i < 10; i++) expect((await call('POST', '/auth/login', { email: c.email, password: 'sai-mat-khau' })).status).toBe(401);
    expect((await call('POST', '/auth/login', { email: c.email, password: PASS })).status).toBe(429);
  });
  it('email không tồn tại trả về cùng lỗi với sai mật khẩu', async () => {
    const c = await company();
    const a = await call('POST', '/auth/login', { email: 'khongco@cty.vn', password: PASS });
    const b = await call('POST', '/auth/login', { email: c.email, password: 'sai-mat-khau' });
    expect(a).toEqual(b);
  });
  it('mã gia hạn cũ dùng lại thì cả chuỗi bị thu hồi', async () => {
    const c = await company();
    const next = await call('POST', '/auth/refresh', { refreshToken: c.refresh });
    expect(next.status).toBe(200);
    // Trong vài giây đầu coi là hai tab cùng gia hạn, vẫn cho qua.
    expect((await call('POST', '/auth/refresh', { refreshToken: c.refresh })).status).toBe(200);
    await test.db.system((x) => x.query("UPDATE refresh_tokens SET rotated_at = now() - interval '5 minutes' WHERE rotated_at IS NOT NULL"));
    expect((await call('POST', '/auth/refresh', { refreshToken: c.refresh })).status).toBe(401);
    expect((await call('POST', '/auth/refresh', { refreshToken: next.body.refreshToken })).status).toBe(401);
  });
  it('đăng xuất thì không gia hạn được nữa', async () => {
    const c = await company();
    await call('POST', '/auth/logout', { refreshToken: c.refresh });
    expect((await call('POST', '/auth/refresh', { refreshToken: c.refresh })).status).toBe(401);
  });
});

describe('mời và đặt lại mật khẩu', () => {
  it('đường dẫn mời dùng đúng một lần', async () => {
    const c = await company();
    const m = await member(c.token);
    expect((await call('GET', `/auth/link/${m.link}`)).body).toMatchObject({ kind: 'invite', email: m.email });
    expect((await call('POST', '/auth/accept-invite', { token: m.link, password: PASS })).status).toBe(200);
    expect((await call('POST', '/auth/accept-invite', { token: m.link, password: PASS })).body.code).toBe('LINK_INVALID');
  });
  it('tạo đường dẫn mới thì đường dẫn cũ hết hiệu lực', async () => {
    const c = await company();
    const m = await member(c.token);
    const fresh = await call('POST', `/users/${m.id}/invite-link`, {}, c.token);
    expect((await call('POST', '/auth/accept-invite', { token: m.link, password: PASS })).body.code).toBe('LINK_INVALID');
    expect((await call('POST', '/auth/accept-invite', { token: fresh.body.token, password: PASS })).status).toBe(200);
  });
  it('đường dẫn quá hạn bị từ chối', async () => {
    const c = await company();
    const m = await member(c.token);
    await test.db.system((x) => x.query("UPDATE links SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [m.id]));
    expect((await call('POST', '/auth/accept-invite', { token: m.link, password: PASS })).body.code).toBe('LINK_INVALID');
  });
  it('đặt lại mật khẩu đăng xuất mọi thiết bị', async () => {
    const c = await company();
    const m = await joined(c.token);
    const link = await call('POST', `/users/${m.id}/reset-link`, {}, c.token);
    expect((await call('POST', '/auth/reset-password', { token: link.body.token, password: 'mat-khau-moi-22' })).status).toBe(200);
    expect((await call('POST', '/auth/refresh', { refreshToken: m.refresh })).status).toBe(401);
    expect((await call('POST', '/auth/login', { email: m.email, password: PASS })).status).toBe(401);
    expect((await call('POST', '/auth/login', { email: m.email, password: 'mat-khau-moi-22' })).status).toBe(200);
  });
});

describe('quyền và cách ly', () => {
  it('thành viên không mời được người', async () => {
    const c = await company();
    const m = await joined(c.token);
    expect((await call('POST', '/users', { name: 'x', email: 'x@y.vn', role: 'admin' }, m.token)).status).toBe(403);
  });
  it('công ty B không sửa, khóa hay lấy đường dẫn của người công ty A', async () => {
    const [a, b] = [await company(), await company()];
    const m = await member(a.token);
    expect((await call('PATCH', `/users/${m.id}`, { name: 'hack' }, b.token)).status).toBe(404);
    expect((await call('POST', `/users/${m.id}/reset-link`, {}, b.token)).status).toBe(404);
    expect((await call('POST', `/users/${m.id}/lock`, { replacementId: b.id }, b.token)).status).toBe(404);
    expect((await call('GET', '/users', undefined, b.token)).body).toHaveLength(1);
  });
  it('không gán được quản lý hoặc phòng ban của công ty khác', async () => {
    const [a, b] = [await company(), await company()];
    const m = await member(b.token);
    const d = await call('POST', '/departments', { name: 'Kho' }, a.token);
    expect((await call('PATCH', `/users/${m.id}`, { managerId: a.id }, b.token)).status).toBe(400);
    expect((await call('PATCH', `/users/${m.id}`, { departmentId: d.body.id }, b.token)).status).toBe(400);
  });
  it('không có mã hoặc mã sai thì 401; mã sai dạng trên đường dẫn thì 404', async () => {
    expect((await call('GET', '/me')).status).toBe(401);
    expect((await call('GET', '/me', undefined, 'a.b.c')).status).toBe(401);
    const c = await company();
    expect((await call('PATCH', '/users/khong-phai-uuid', { name: 'x' }, c.token)).status).toBe(404);
  });
});

describe('sửa và khóa người dùng', () => {
  it('mỗi lần sửa tăng số phiên bản của sự kiện', async () => {
    const c = await company();
    const m = await member(c.token);
    await call('PATCH', `/users/${m.id}`, { name: 'Tên mới', managerId: c.id }, c.token);
    expect((await events('user.upserted')).filter((e) => e.id === m.id).map((e) => e.version)).toEqual([1, 2]);
  });
  it('không hạ quyền hay khóa quản trị cuối cùng', async () => {
    const c = await company();
    const m = await joined(c.token);
    expect((await call('PATCH', `/users/${c.id}`, { role: 'member' }, c.token)).body.code).toBe('LAST_ADMIN');
    expect((await call('POST', `/users/${c.id}/lock`, { replacementId: m.id }, c.token)).status).toBe(409);
  });
  it('khóa: chuyển vai trò quản lý, trưởng phòng và chặn đăng nhập', async () => {
    const c = await company();
    const boss = await joined(c.token);
    const next = await joined(c.token, { managerId: boss.id });
    const staff = await member(c.token, { managerId: boss.id });
    const d = await call('POST', '/departments', { name: 'Kinh doanh', headId: boss.id }, c.token);
    const r = await call('POST', `/users/${boss.id}/lock`, { replacementId: next.id }, c.token);
    expect(r.status).toBe(200);
    const users = (await call('GET', '/users', undefined, c.token)).body as { id: string; managerId: string | null; status: string }[];
    expect(users.find((u) => u.id === staff.id)!.managerId).toBe(next.id);
    expect(users.find((u) => u.id === next.id)!.managerId).toBeNull();
    const depts = (await call('GET', '/departments', undefined, c.token)).body as { id: string; headId: string }[];
    expect(depts.find((x) => x.id === d.body.id)!.headId).toBe(next.id);
    expect((await call('POST', '/auth/refresh', { refreshToken: boss.refresh })).status).toBe(401);
    expect((await call('POST', '/auth/login', { email: boss.email, password: PASS })).status).toBe(401);
    expect(await events('user.locked')).toContainEqual({ userId: boss.id, replacementId: next.id, ownerId: next.id, version: expect.any(Number) });
    expect((await call('POST', `/users/${boss.id}/unlock`, {}, c.token)).status).toBe(200);
    expect((await call('POST', '/auth/login', { email: boss.email, password: PASS })).status).toBe(200);
  });
  it('người bàn giao phải đang hoạt động', async () => {
    const c = await company();
    const [m, pending] = [await joined(c.token), await member(c.token)];
    expect((await call('POST', `/users/${m.id}/lock`, { replacementId: pending.id }, c.token)).status).toBe(400);
    expect((await call('POST', `/users/${m.id}/lock`, { replacementId: m.id }, c.token)).status).toBe(400);
  });
  it('người đang phụ trách quy trình cần người phụ trách mới đủ vai trò', async () => {
    const c = await company();
    const owner = await joined(c.token, { role: 'designer' });
    const plain = await joined(c.token);
    owners.add(owner.id);
    expect((await call('POST', `/users/${owner.id}/lock`, { replacementId: plain.id }, c.token)).body.code).toBe('OWNER_REQUIRED');
    expect((await call('PATCH', `/users/${owner.id}`, { role: 'member' }, c.token)).body.code).toBe('OWNS_TEMPLATES');
    const r = await call('POST', `/users/${owner.id}/lock`, { replacementId: plain.id, ownerId: c.id }, c.token);
    expect(r.status).toBe(200);
    expect(await events('user.locked')).toContainEqual({ userId: owner.id, replacementId: plain.id, ownerId: c.id, version: expect.any(Number) });
  });
});

describe('quyền lấy theo tình trạng hiện tại, không theo mã phiên cũ', () => {
  it('quản trị vừa bị khóa không tự mở khóa, không lấy được đường dẫn mật khẩu của người khác', async () => {
    const c = await company();
    const bad = await joined(c.token, { role: 'admin' });
    expect((await call('POST', `/users/${bad.id}/lock`, { replacementId: c.id }, c.token)).status).toBe(200);
    expect((await call('POST', `/users/${bad.id}/unlock`, {}, bad.token)).status).toBe(401);
    expect((await call('POST', `/users/${c.id}/reset-link`, {}, bad.token)).status).toBe(401);
    expect((await call('GET', '/users', undefined, bad.token)).status).toBe(401);
    expect((await call('PATCH', '/me', { name: 'x' }, bad.token)).status).toBe(401);
  });
  it('quản trị vừa bị hạ quyền không tự nâng lại', async () => {
    const c = await company();
    const ex = await joined(c.token, { role: 'admin' });
    await call('PATCH', `/users/${ex.id}`, { role: 'member' }, c.token);
    expect((await call('PATCH', `/users/${ex.id}`, { role: 'admin' }, ex.token)).status).toBe(403);
    expect((await call('POST', '/departments', { name: 'Kho' }, ex.token)).status).toBe(403);
    expect((await call('PUT', '/company/calendar', { days: [1], start: '08:00', end: '17:00', breakStart: null, breakEnd: null, holidays: [] }, ex.token)).status).toBe(403);
  });
});

describe('phòng ban và lịch', () => {
  it('phòng còn người thì không xóa được', async () => {
    const c = await company();
    const d = await call('POST', '/departments', { name: 'Kho' }, c.token);
    expect((await call('POST', '/departments', { name: 'kho' }, c.token)).status).toBe(409);
    const m = await member(c.token, { departmentId: d.body.id });
    expect((await call('DELETE', `/departments/${d.body.id}`, undefined, c.token)).status).toBe(409);
    await call('PATCH', `/users/${m.id}`, { departmentId: null }, c.token);
    expect((await call('DELETE', `/departments/${d.body.id}`, undefined, c.token)).status).toBe(200);
  });
  it('lịch sai thứ tự giờ hoặc không có ngày làm việc bị từ chối', async () => {
    const c = await company();
    const ok = { days: [1, 2], start: '08:00', end: '17:00', breakStart: '12:00', breakEnd: '13:00', holidays: ['2027-01-01'] };
    expect((await call('PUT', '/company/calendar', { ...ok, days: [] }, c.token)).status).toBe(400);
    expect((await call('PUT', '/company/calendar', { ...ok, end: '07:00' }, c.token)).status).toBe(400);
    expect((await call('PUT', '/company/calendar', { ...ok, breakEnd: null }, c.token)).status).toBe(400);
    expect((await call('PUT', '/company/calendar', ok, c.token)).status).toBe(200);
    expect((await call('GET', '/company', undefined, c.token)).body.calendar).toEqual(ok);
  });
});
