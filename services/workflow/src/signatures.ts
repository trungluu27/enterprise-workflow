import { randomUUID } from 'node:crypto';
import { Body, Controller, Delete, Get, Inject, Param, Put, Res } from '@nestjs/common';
import { CurrentUser, Db, idOf, invalid, notFound, type AuthUser } from '@ew/platform';
import type { Response } from 'express';
import { asActor } from './org';
import { STORAGE, type Storage } from './storage';
import { getTicket } from './tickets';

const mimeOf = (b: Buffer) => (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png' : b.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : null);

/** Ảnh chữ ký để hiện trên bản in. Đây không phải chữ ký số. */
@Controller()
export class SignaturesController {
  constructor(
    @Inject(Db) private db: Db,
    @Inject(STORAGE) private storage: Storage,
  ) {}

  @Get('me/signature')
  current(@CurrentUser() user: AuthUser) {
    return asActor(this.db, user, async (c, me) => ({ id: (await c.query('SELECT id FROM signatures WHERE user_id = $1 AND active', [me.id])).rows[0]?.id ?? null }));
  }

  @Put('me/signature')
  async save(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    if (!Buffer.isBuffer(body)) throw invalid('Ảnh trống.');
    if (body.length > 1024 * 1024) throw invalid('Ảnh chữ ký tối đa 1 MB.');
    const mime = mimeOf(body);
    if (!mime) throw invalid('Chỉ nhận ảnh PNG hoặc JPG.');
    await asActor(this.db, user, async () => {});
    const id = randomUUID();
    await this.storage.put(`${user.tenantId}/${id}`, body, mime);
    return asActor(this.db, user, async (c, me) => {
      await c.query('SELECT 1 FROM org_users WHERE id = $1 FOR UPDATE', [me.id]);
      await c.query('UPDATE signatures SET active = false WHERE user_id = $1 AND active', [me.id]);
      await c.query('INSERT INTO signatures (id, tenant_id, user_id, mime, size) VALUES ($1, $2, $3, $4, $5)', [id, me.tenantId, me.id, mime, body.length]);
      return { id };
    });
  }

  @Delete('me/signature')
  remove(@CurrentUser() user: AuthUser) {
    return asActor(this.db, user, async (c, me) => {
      await c.query('UPDATE signatures SET active = false WHERE user_id = $1 AND active', [me.id]);
      return { ok: true };
    });
  }

  @Get('me/signature/image')
  async mine(@CurrentUser() user: AuthUser, @Res() res: Response) {
    const s = await asActor(this.db, user, async (c, me) => (await c.query('SELECT * FROM signatures WHERE user_id = $1 AND active', [me.id])).rows[0]);
    await this.send(user, s, res);
  }

  /** Chỉ lấy được chữ ký đã dùng trên một phiếu mà mình được xem. */
  @Get('tickets/:id/signatures/:signatureId')
  async onTicket(@CurrentUser() user: AuthUser, @Param('id') ticketId: string, @Param('signatureId') signatureId: string, @Res() res: Response) {
    const s = await asActor(this.db, user, async (c, me) => {
      const t = await getTicket(c, me, ticketId);
      return (await c.query('SELECT s.* FROM signatures s WHERE s.id = $1 AND EXISTS (SELECT 1 FROM history h WHERE h.ticket_id = $2 AND h.signature_id = s.id)', [idOf(signatureId, 'chữ ký'), t.id])).rows[0];
    });
    await this.send(user, s, res);
  }

  private async send(user: AuthUser, s: { id: string; mime: string; size: number } | undefined, res: Response) {
    if (!s) throw notFound('chữ ký');
    const stream = await this.storage.get(`${user.tenantId}/${s.id}`);
    res.set({ 'content-type': s.mime, 'content-length': String(s.size), 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' });
    stream.on('error', () => res.destroy()).pipe(res);
  }
}
