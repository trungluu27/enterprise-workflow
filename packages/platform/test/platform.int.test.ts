import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Db, emit, startConsumer, OutboxRelay, type DomainEvent } from '../src/index';
import { createTestDb, waitFor, type TestDb } from '../src/testing';

const A = randomUUID();
const B = randomUUID();
let test: TestDb;
let db: Db;

beforeAll(async () => {
  test = await createTestDb('platform_test', resolve(import.meta.dirname, 'migrations'));
  db = test.db;
  await db.tenant(A, (c) => c.query('INSERT INTO notes (tenant_id, body) VALUES ($1, $2)', [A, 'của A']));
});
afterAll(() => test.drop());

describe('cách ly công ty', () => {
  it('công ty B không đọc được dòng của công ty A', async () => {
    const rows = await db.tenant(B, async (c) => (await c.query('SELECT * FROM notes')).rows);
    expect(rows).toEqual([]);
  });
  it('công ty B không ghi được dòng gắn mã công ty A', async () => {
    await expect(
      db.tenant(B, (c) => c.query('INSERT INTO notes (tenant_id, body) VALUES ($1, $2)', [A, 'giả mạo'])),
    ).rejects.toThrow(/row-level security/);
  });
  it('kết nối không gắn công ty thì không thấy gì', async () => {
    expect((await db.pool.query('SELECT * FROM notes')).rows).toEqual([]);
  });
  it('mã công ty không rò sang giao dịch kế tiếp trên cùng kết nối', async () => {
    await db.tenant(A, (c) => c.query('SELECT 1'));
    expect((await db.pool.query('SELECT * FROM notes')).rows).toEqual([]);
  });
});

describe('sự kiện', () => {
  it('giao dịch bị hủy thì không phát sự kiện', async () => {
    await expect(
      db.tenant(A, async (c) => {
        await emit(c, { type: 'x', tenantId: A, payload: {} });
        throw new Error('hủy');
      }),
    ).rejects.toThrow('hủy');
    const n = await db.system(async (c) => (await c.query('SELECT count(*)::int n FROM outbox')).rows[0].n);
    expect(n).toBe(0);
  });

  it('sự kiện lỗi tạm thời được thử lại trước khi xử lý sự kiện sau, giữ đúng thứ tự', async () => {
    const queue = `test-${randomUUID()}`;
    const seen: number[] = [];
    let fails = 2;
    const consumer = startConsumer(db, queue, async (_c, e) => {
      const n = (e.payload as { n: number }).n;
      if (n === 1 && fails-- > 0) throw new Error('tạm lỗi');
      seen.push(n);
    }, 20);
    const relay = new OutboxRelay(db, [queue]);
    try {
      for (const n of [1, 2]) await db.tenant(A, (c) => emit(c, { type: 'x', tenantId: A, payload: { n } }));
      await relay.flush();
      await waitFor(() => seen.length === 2);
      expect(seen).toEqual([1, 2]);
    } finally {
      await consumer.close();
      await relay.close();
    }
  });

  it('sự kiện giao hai lần chỉ được xử lý một lần', async () => {
    const queue = `test-${randomUUID()}`;
    const seen: DomainEvent[] = [];
    const consumer = startConsumer(db, queue, async (_c, e) => void seen.push(e));
    const relay = new OutboxRelay(db, [queue]);
    try {
      await db.tenant(A, (c) => emit(c, { type: 'note.created', tenantId: A, payload: { n: 1 } }));
      await relay.flush();
      await waitFor(() => seen.length === 1);
      await relay.queues[0]!.add('note.created', seen[0]!, { jobId: randomUUID() });
      await db.tenant(A, (c) => emit(c, { type: 'note.created', tenantId: A, payload: { n: 2 } }));
      await relay.flush();
      await waitFor(() => seen.some((e) => (e.payload as { n: number }).n === 2));
      expect(seen.map((e) => (e.payload as { n: number }).n)).toEqual([1, 2]);
    } finally {
      await consumer.close();
      await relay.close();
    }
  });
});
