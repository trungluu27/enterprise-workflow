import { queues } from '@ew/contracts';
import { createApp, Db, OutboxRelay, startConsumer } from '@ew/platform';
import { workflowModule } from './app';
import { cleanup, scanDeadlines } from './deadlines';
import { handleIdentityEvent, sweepLocked } from './handover';
import { createStorage } from './storage';
import { scanReports } from './work-reports';

const db = new Db(process.env.WORKFLOW_DATABASE_URL!, 20);
const storage = createStorage();
const relay = new OutboxRelay(db, [queues.worker]);
const consumer = startConsumer(db, queues.workflow, handleIdentityEvent);

const app = await createApp(workflowModule({ db, storage }));
await app.listen(Number(process.env.PORT ?? 4102));
relay.start();

/** Chạy lặp lại nhưng không chồng lên nhau. */
const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
  let busy = false;
  return setInterval(async () => {
    if (busy) return;
    busy = true;
    await fn().catch((e: Error) => console.error(`[${name}]`, e.message));
    busy = false;
  }, ms);
};
const timers = [every(30_000, 'nhắc hạn', () => scanDeadlines(db)), every(30_000, 'báo cáo', () => scanReports(db)), every(300_000, 'bàn giao', () => sweepLocked(db)), every(3600_000, 'dọn dẹp', () => cleanup(db, storage))];
console.log('[workflow] sẵn sàng');

for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.once(s, async () => {
    timers.forEach(clearInterval);
    await consumer.close();
    await relay.close();
    await app.close();
    await db.close();
    process.exit(0);
  });
}
