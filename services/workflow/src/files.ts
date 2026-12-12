import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, Inject, Param, Post, Query, Res } from '@nestjs/common';
import { EngineError, type Data } from '@ew/engine';
import { AppError, CurrentUser, Db, forbidden, idOf, invalid, notFound, Public, type AuthUser, type Tx } from '@ew/platform';
import type { Response } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import { asActor, type Actor } from './org';
import { STORAGE, type Storage } from './storage';
import { getTicket, type TicketRow } from './tickets';

const zip = (b: Buffer) => b.subarray(0, 4).toString('hex') === '504b0304';
const ole = (b: Buffer) => b.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1';
const jpg = (b: Buffer) => b.subarray(0, 3).toString('hex') === 'ffd8ff';
const office = 'application/vnd.openxmlformats-officedocument';

/** Loại tệp được nhận; nội dung đầu tệp phải khớp với đuôi. */
const kinds: Record<string, { mime: string; matches: (b: Buffer) => boolean; inline?: boolean }> = {
  pdf: { mime: 'application/pdf', matches: (b) => b.subarray(0, 1024).includes('%PDF'), inline: true },
  png: { mime: 'image/png', matches: (b) => b.subarray(0, 4).toString('hex') === '89504e47', inline: true },
  jpg: { mime: 'image/jpeg', matches: jpg, inline: true },
  jpeg: { mime: 'image/jpeg', matches: jpg, inline: true },
  webp: { mime: 'image/webp', matches: (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP', inline: true },
  docx: { mime: `${office}.wordprocessingml.document`, matches: zip },
  xlsx: { mime: `${office}.spreadsheetml.sheet`, matches: zip },
  doc: { mime: 'application/msword', matches: ole },
  xls: { mime: 'application/vnd.ms-excel', matches: ole },
};
const inlineMimes = new Set(Object.values(kinds).filter((k) => k.inline).map((k) => k.mime));

/** Gắn tệp vừa tải lên vào phiếu. Chỉ nhận tệp của chính người này hoặc tệp đã thuộc phiếu. */
export async function attachFiles(c: Tx, t: TicketRow, source: Data | string[], me: Actor) {
  const ids = Array.isArray(source)
    ? source
    : t.definition.fields.filter((f) => f.type === 'file').flatMap((f) => (Array.isArray(source[f.id]) ? (source[f.id] as string[]) : []));
  if (!ids.length) return;
  const { rows } = await c.query(
    `UPDATE files SET ticket_id = $2 WHERE id::text = ANY($1) AND (ticket_id = $2 OR (ticket_id IS NULL AND uploaded_by = $3)) RETURNING id`,
    [ids, t.id, me.id],
  );
  if (rows.length !== new Set(ids).size) throw new EngineError('DATA_INVALID', 'Có tệp không còn dùng được. Hãy tải lên lại.');
}

const secret = () => new TextEncoder().encode(process.env.FILE_TOKEN_SECRET ?? '');

@Controller('files')
export class FilesController {
  constructor(
    @Inject(Db) private db: Db,
    @Inject(STORAGE) private storage: Storage,
  ) {}

  @Post()
  async upload(@CurrentUser() user: AuthUser, @Query('name') rawName: unknown, @Body() body: unknown) {
    if (!Buffer.isBuffer(body) || !body.length) throw invalid('Tệp trống.');
    const name = String(rawName ?? '').replace(/[\\/\u0000-\u001f]/g, '_').trim().slice(-200);
    const kind = kinds[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''];
    if (!kind) throw invalid('Chỉ nhận tệp PDF, ảnh, Word và Excel.');
    if (!kind.matches(body)) throw invalid('Nội dung tệp không đúng với đuôi tệp.');
    const id = randomUUID();
    await asActor(this.db, user, async () => {});
    await this.storage.put(`${user.tenantId}/${id}`, body, kind.mime);
    await asActor(this.db, user, (c) =>
      c.query('INSERT INTO files (id, tenant_id, uploaded_by, name, mime, size) VALUES ($1, $2, $3, $4, $5, $6)', [id, user.tenantId, user.userId, name, kind.mime, body.length]),
    );
    return { id, name, mime: kind.mime, size: body.length };
  }

  @Get(':id/link')
  link(@CurrentUser() user: AuthUser, @Param('id') fileId: string) {
    return asActor(this.db, user, async (c, me) => {
      const f = (await c.query('SELECT * FROM files WHERE id = $1', [idOf(fileId, 'tệp')])).rows[0];
      if (!f) throw notFound('tệp');
      if (f.ticket_id) await getTicket(c, me, f.ticket_id);
      else if (f.uploaded_by !== me.id) throw notFound('tệp');
      const token = await new SignJWT({ tid: user.tenantId }).setProtectedHeader({ alg: 'HS256' }).setSubject(f.id).setExpirationTime('5m').sign(secret());
      return { token };
    });
  }

  @Public()
  @Get('download')
  async download(@Query('token') token: unknown, @Res() res: Response) {
    const claims = await jwtVerify(String(token ?? ''), secret(), { algorithms: ['HS256'] }).catch(() => null);
    if (!claims) throw forbidden('Đường dẫn tải tệp đã hết hạn. Hãy mở lại từ phiếu.');
    const tenantId = claims.payload.tid as string;
    const f = await this.db.tenant(tenantId, async (c) => (await c.query('SELECT * FROM files WHERE id = $1', [claims.payload.sub])).rows[0]);
    if (!f) throw notFound('tệp');
    const stream = await this.storage.get(`${tenantId}/${f.id}`).catch(() => {
      throw new AppError(503, 'UNAVAILABLE', 'Kho tệp đang bận. Hãy thử lại sau.');
    });
    res.set({
      'content-type': f.mime,
      'content-length': String(f.size),
      'content-disposition': `${inlineMimes.has(f.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'cache-control': 'private, no-store',
    });
    stream.on('error', () => res.destroy()).pipe(res);
  }
}
