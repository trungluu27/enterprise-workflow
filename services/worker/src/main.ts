import { queues } from '@ew/contracts';
import { createApp, Db, startConsumer } from '@ew/platform';
import { saveNotifications, workerModule } from './app';

const db = new Db(process.env.WORKER_DATABASE_URL!);
const consumer = startConsumer(db, queues.worker, saveNotifications);
const app = await createApp(workerModule({ db }));
await app.listen(Number(process.env.PORT ?? 4103));

const prune = setInterval(() => {
  db.system(async (c) => {
    await c.query("DELETE FROM notifications WHERE created_at < now() - interval '90 days'");
    await c.query("DELETE FROM processed_events WHERE at < now() - interval '30 days'");
  }).catch((e: Error) => console.error('[dọn dẹp]', e.message));
}, 3600_000);
console.log('[worker] sẵn sàng');

for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.once(s, async () => {
    clearInterval(prune);
    await consumer.close();
    await app.close();
    await db.close();
    process.exit(0);
  });
}
