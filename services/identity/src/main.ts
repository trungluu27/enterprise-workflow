import { queues } from '@ew/contracts';
import { AppError, createApp, Db, OutboxRelay } from '@ew/platform';
import { identityModule } from './app';

const db = new Db(process.env.IDENTITY_DATABASE_URL!);
const relay = new OutboxRelay(db, [queues.workflow]);

const ownsTemplates = async (authorization: string, userId: string) => {
  const res = await fetch(`${process.env.WORKFLOW_URL}/users/${userId}/ownership`, { headers: { authorization }, signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!res?.ok) throw new AppError(503, 'UNAVAILABLE', 'Chưa kiểm tra được quy trình người này phụ trách. Hãy thử lại sau ít phút.');
  return ((await res.json()) as { templates: number }).templates > 0;
};

const app = await createApp(identityModule({ db, ownsTemplates }));
await app.listen(Number(process.env.PORT ?? 4101));
relay.start();
console.log('[identity] sẵn sàng');
for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.once(s, async () => {
    await relay.close();
    await app.close();
    await db.close();
    process.exit(0);
  });
}
