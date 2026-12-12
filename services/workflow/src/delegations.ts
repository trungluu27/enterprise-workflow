import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { formatDate, isDate, shiftDate, vnDate } from '@ew/engine';
import { conflict, CurrentUser, Db, forbidden, idOf, invalid, notFound, parse, type AuthUser } from '@ew/platform';
import { z } from 'zod';
import { asActor, notify } from './org';

export const NO_TICKET = { ticketId: null, ticketCode: null, link: '/tai-khoan' } as const;

const day = z.string().refine(isDate, 'Ngày không hợp lệ.');
const view = (d: any) => ({ id: d.id, userId: d.user_id, delegateId: d.delegate_id, startsOn: d.starts_on, endsOn: d.ends_on });

@Controller('delegations')
export class DelegationsController {
  constructor(@Inject(Db) private db: Db) {}

  /** Ủy quyền còn hiệu lực hoặc sắp tới, của mình hoặc cho mình; Quản trị thấy tất cả. */
  @Get()
  list(@CurrentUser() user: AuthUser) {
    return asActor(this.db, user, async (c, me) => {
      const { rows } = await c.query(
        'SELECT * FROM delegations WHERE cancelled_at IS NULL AND ends_on >= $1 AND ($2 OR user_id = $3 OR delegate_id = $3) ORDER BY starts_on',
        [vnDate(new Date()), me.role === 'admin', me.id],
      );
      return rows.map(view);
    });
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ userId: z.uuid().optional(), delegateId: z.uuid('Hãy chọn người nhận ủy quyền.'), startsOn: day, endsOn: day }), body);
    return asActor(this.db, user, async (c, me) => {
      const userId = b.userId ?? me.id;
      if (userId !== me.id && me.role !== 'admin') throw forbidden('Chỉ Quản trị mới tạo ủy quyền hộ người khác.');
      if (userId === b.delegateId) throw invalid('Không thể ủy quyền cho chính mình.');
      const today = vnDate(new Date());
      if (b.endsOn < b.startsOn) throw invalid('Ngày kết thúc phải từ ngày bắt đầu trở đi.');
      if (b.startsOn < today) throw invalid('Ngày bắt đầu không được ở quá khứ.');
      if (b.endsOn > shiftDate(b.startsOn, 366)) throw invalid('Mỗi lần ủy quyền tối đa một năm.');
      // Khóa dòng người ủy quyền để hai yêu cầu cùng lúc không tạo hai khoảng chồng nhau.
      const people = (await c.query("SELECT id FROM org_users WHERE id = ANY($1) AND status = 'active' ORDER BY id FOR UPDATE", [[userId, b.delegateId]])).rows;
      if (people.length !== 2) throw invalid('Người nhận ủy quyền phải đang hoạt động trong công ty.');
      const clash = await c.query('SELECT 1 FROM delegations WHERE user_id = $1 AND cancelled_at IS NULL AND starts_on <= $3 AND ends_on >= $2', [userId, b.startsOn, b.endsOn]);
      if (clash.rowCount) throw conflict('OVERLAP', 'Khoảng này trùng với một ủy quyền đã có. Hãy hủy ủy quyền cũ trước.');
      const { rows } = await c.query(
        'INSERT INTO delegations (tenant_id, user_id, delegate_id, starts_on, ends_on, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
        [me.tenantId, userId, b.delegateId, b.startsOn, b.endsOn, me.id],
      );
      const who = (await c.query('SELECT name FROM org_users WHERE id = $1', [userId])).rows[0].name;
      const time = b.startsOn === b.endsOn ? `ngày ${formatDate(b.startsOn)}` : `từ ${formatDate(b.startsOn)} đến ${formatDate(b.endsOn)}`;
      await notify(c, me.tenantId, { ...NO_TICKET, type: 'delegated', userIds: [b.delegateId], title: `Ủy quyền ${time}`, body: `${who} nhờ bạn xử lý thay công việc` }, me.id);
      return view(rows[0]);
    });
  }

  @HttpCode(200)
  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return asActor(this.db, user, async (c, me) => {
      const done = await c.query('UPDATE delegations d SET cancelled_at = now() FROM org_users u WHERE d.id = $1 AND d.cancelled_at IS NULL AND (d.user_id = $2 OR $3) AND u.id = d.user_id RETURNING d.delegate_id, u.name', [idOf(id, 'ủy quyền'), me.id, me.role === 'admin']);
      if (!done.rowCount) throw notFound('ủy quyền');
      await notify(c, me.tenantId, { ...NO_TICKET, type: 'delegation_ended', userIds: [done.rows[0].delegate_id], title: 'Ủy quyền đã hủy', body: `Bạn không còn xử lý thay ${done.rows[0].name}` }, me.id);
      return { ok: true };
    });
  }
}
