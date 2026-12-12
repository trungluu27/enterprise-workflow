import type { NotifyPayload } from '@ew/contracts';
import { Body, Controller, Get, HttpCode, Inject, Module, Post, Query } from '@nestjs/common';
import { CurrentUser, Db, httpProviders, parse, type AuthUser, type DomainEvent, type Tx } from '@ew/platform';
import { z } from 'zod';

const PAGE = 30;

/** Lưu thông báo trong web. Đây cũng là nơi thêm kênh gửi email hoặc Zalo sau này. */
export async function saveNotifications(c: Tx, e: DomainEvent) {
  if (e.type !== 'notify') return;
  const p = e.payload as NotifyPayload;
  await c.query(
    `INSERT INTO notifications (tenant_id, user_id, type, ticket_id, ticket_code, title, body, link) SELECT $1, u, $3, $4, $5, $6, $7, $8 FROM unnest($2::uuid[]) u`,
    [e.tenantId, p.userIds, p.type, p.ticketId, p.ticketCode, p.title, p.body, p.link ?? null],
  );
}

@Controller('notifications')
export class NotificationsController {
  constructor(@Inject(Db) private db: Db) {}

  @Get()
  list(@CurrentUser() me: AuthUser, @Query('before') before?: string) {
    const b = parse(z.coerce.number().int().positive().optional(), before);
    return this.db.tenant(me.tenantId, async (c) => {
      const { rows } = await c.query('SELECT * FROM notifications WHERE user_id = $1 AND ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT $3', [me.userId, b ?? null, PAGE + 1]);
      const page = rows.slice(0, PAGE);
      return {
        items: page.map((n) => ({
          id: n.id, type: n.type, ticketId: n.ticket_id, ticketCode: n.ticket_code, link: n.link ?? `/phieu/${n.ticket_id}`, title: n.title, body: n.body,
          createdAt: n.created_at.toISOString(), read: n.read_at !== null,
        })),
        next: rows.length > PAGE ? page.at(-1)!.id : null,
      };
    });
  }

  @Get('unread')
  unread(@CurrentUser() me: AuthUser) {
    return this.db.tenant(me.tenantId, async (c) =>
      (await c.query('SELECT count(*)::int count FROM notifications WHERE user_id = $1 AND read_at IS NULL', [me.userId])).rows[0],
    );
  }

  @HttpCode(200)
  @Post('read')
  read(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ ids: z.array(z.number().int()).max(500).default([]), all: z.boolean().default(false) }), body);
    return this.db.tenant(me.tenantId, async (c) => {
      await c.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND ($2 OR id = ANY($3))', [me.userId, b.all, b.ids]);
      return { ok: true };
    });
  }
}

@Module({})
export class WorkerModule {}
export const workerModule = (deps: { db: Db }) => ({
  module: WorkerModule,
  controllers: [NotificationsController],
  providers: [{ provide: Db, useValue: deps.db }, ...httpProviders],
});
