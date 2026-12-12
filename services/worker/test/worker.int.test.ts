import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { NotifyPayload } from '@ew/contracts';
import { createApp, signAccess } from '@ew/platform';
import { createTestDb, type TestDb } from '@ew/platform/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { saveNotifications, workerModule } from '../src/app';

let test: TestDb;
let app: Awaited<ReturnType<typeof createApp>>;
let base = '';
beforeAll(async () => {
  test = await createTestDb('worker', resolve(import.meta.dirname, '../migrations'));
  app = await createApp(workerModule({ db: test.db }));
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
afterAll(async () => {
  await app.close();
  await test.drop();
});

const payload = (userIds: string[], title = 'Phiếu'): NotifyPayload => ({ type: 'task_assigned', userIds, ticketId: randomUUID(), ticketCode: 'TT-1', title, body: 'Chờ bạn' });
async function as(tenantId: string, userId: string) {
  const token = await signAccess({ userId, tenantId, role: 'member' });
  return async (method: string, path: string, body?: unknown) =>
    (await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json() as Promise<any>;
}

it('mỗi người chỉ thấy và chỉ đánh dấu đọc được thông báo của mình', async () => {
  const [t, a, b] = [randomUUID(), randomUUID(), randomUUID()];
  await test.db.tenant(t, (c) => saveNotifications(c, { id: randomUUID(), type: 'notify', tenantId: t, payload: payload([a, b]) }));
  const [asA, asB] = [await as(t, a), await as(t, b)];
  const list = await asA('GET', '/notifications');
  expect(list.items).toHaveLength(1);
  expect((await asB('GET', '/notifications/unread')).count).toBe(1);
  await asB('POST', '/notifications/read', { ids: [list.items[0].id] });
  expect((await asA('GET', '/notifications/unread')).count).toBe(1);
  await asA('POST', '/notifications/read', { all: true });
  expect((await asA('GET', '/notifications/unread')).count).toBe(0);
  expect((await asB('GET', '/notifications/unread')).count).toBe(1);
});

it('cùng mã người nhưng khác công ty thì không thấy gì', async () => {
  const [t, a] = [randomUUID(), randomUUID()];
  await test.db.tenant(t, (c) => saveNotifications(c, { id: randomUUID(), type: 'notify', tenantId: t, payload: payload([a]) }));
  expect((await (await as(randomUUID(), a))('GET', '/notifications')).items).toEqual([]);
});

it('tải từng trang không trùng, không sót', async () => {
  const [t, a] = [randomUUID(), randomUUID()];
  for (let i = 0; i < 35; i++) await test.db.tenant(t, (c) => saveNotifications(c, { id: randomUUID(), type: 'notify', tenantId: t, payload: payload([a], `P${i}`) }));
  const me = await as(t, a);
  const p1 = await me('GET', '/notifications');
  const p2 = await me('GET', `/notifications?before=${p1.next}`);
  expect([p1.items.length, p2.items.length, p2.next]).toEqual([30, 5, null]);
  expect(new Set([...p1.items, ...p2.items].map((x: any) => x.title)).size).toBe(35);
});
