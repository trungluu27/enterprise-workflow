import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { Db, Tx } from './db';

export interface DomainEvent<T = unknown> {
  id: string;
  type: string;
  tenantId: string;
  payload: T;
}

const connect = () => {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null });
  redis.on('error', (e) => console.error('[redis]', e.message));
  return redis;
};

/** Ghi sự kiện trong cùng giao dịch với dữ liệu. */
export async function emit(c: Tx, e: { type: string; tenantId: string; payload: unknown }) {
  await c.query('INSERT INTO outbox (tenant_id, type, payload) VALUES ($1, $2, $3)', [e.tenantId, e.type, JSON.stringify(e.payload)]);
}

/** Đẩy sự kiện từ outbox sang hàng đợi theo đúng thứ tự ghi. */
export class OutboxRelay {
  readonly queues: Queue[];
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private redis = connect();

  constructor(
    private db: Db,
    queueNames: string[],
  ) {
    this.queues = queueNames.map((n) => new Queue(n, { connection: this.redis }));
    for (const q of this.queues) q.on('error', (e) => console.error('[outbox] redis', e.message));
  }

  start(everyMs = 400) {
    this.timer = setInterval(() => {
      this.running ??= this.flush()
        .catch((e: Error) => console.error('[outbox]', e.message))
        .finally(() => (this.running = undefined));
    }, everyMs);
  }

  async flush() {
    await this.db.system(async (c) => {
      // Khóa tư vấn: chỉ một tiến trình đẩy tại một thời điểm, giữ đúng thứ tự.
      const lock = await c.query("SELECT pg_try_advisory_xact_lock(hashtext(current_schema() || ':outbox')) ok");
      if (!lock.rows[0].ok) return;
      const { rows } = await c.query('SELECT seq, id, tenant_id, type, payload FROM outbox WHERE published_at IS NULL ORDER BY seq LIMIT 200');
      if (!rows.length) return;
      for (const r of rows) {
        const event: DomainEvent = { id: r.id, type: r.type, tenantId: r.tenant_id, payload: r.payload };
        for (const q of this.queues) {
          await q.add(r.type, event, {
            jobId: r.id,
            removeOnComplete: 1000,
            removeOnFail: false, // hàng lỗi, chạy lại bằng scripts/retry-failed.ts
          });
        }
      }
      await c.query('UPDATE outbox SET published_at = now() WHERE seq = ANY($1)', [rows.map((r) => r.seq)]);
      await c.query("DELETE FROM outbox WHERE published_at < now() - interval '7 days'");
    });
  }

  async close() {
    clearInterval(this.timer);
    await this.running;
    await Promise.all(this.queues.map((q) => q.close()));
    this.redis.disconnect();
  }
}

const ATTEMPTS = 5;
/**
 * Nhận sự kiện trong giao dịch của đúng công ty; mã sự kiện đã xử lý thì bỏ qua.
 * Thử lại ngay tại chỗ thay vì xếp lại hàng, để sự kiện sau không vượt lên trước sự kiện đang lỗi.
 */
export function startConsumer(db: Db, queue: string, handler: (c: Tx, e: DomainEvent) => Promise<void>, retryMs = 1000) {
  const redis = connect();
  const worker = new Worker<DomainEvent>(
    queue,
    async ({ data }) => {
      for (let n = 1; ; n++) {
        try {
          return await db.tenant(data.tenantId, async (c) => {
            const first = await c.query('INSERT INTO processed_events (id) VALUES ($1) ON CONFLICT DO NOTHING', [data.id]);
            if (first.rowCount) await handler(c, data);
          });
        } catch (e) {
          console.error(`[${queue}] ${data.type} ${data.id} lỗi lần ${n}: ${(e as Error).message}`);
          if (n >= ATTEMPTS) throw e;
          await new Promise((r) => setTimeout(r, retryMs * 2 ** (n - 1)));
        }
      }
    },
    { connection: redis, concurrency: 1 },
  );
  worker.on('failed', (job) => console.error(`[${queue}] ${job?.name} ${job?.id} vào hàng lỗi, chạy lại bằng: pnpm ops retry`));
  worker.on('error', (e) => console.error(`[${queue}]`, e.message));
  return {
    async close() {
      await worker.close();
      redis.disconnect();
    },
  };
}
