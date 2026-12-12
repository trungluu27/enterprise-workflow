// Lệnh cho người vận hành:
//   pnpm ops resync                 phát lại toàn bộ người dùng, phòng ban, công ty sang service Quy trình
//   pnpm ops retry                  chạy lại các sự kiện bị lỗi
//   pnpm ops reset-link <email>     tạo đường dẫn đặt lại mật khẩu khi Quản trị duy nhất quên mật khẩu
import { queues } from '../packages/contracts/src/index';
import { Db, OutboxRelay } from '../packages/platform/src/index';
import { createLink } from '../services/identity/src/auth';
import { emitCompany, emitDepartment, emitUser, type DepartmentRow, type UserRow } from '../services/identity/src/model';

const [command, arg] = process.argv.slice(2);
const db = new Db(process.env.IDENTITY_DATABASE_URL!, 2);
try {
  if (command === 'resync') {
    const n = await db.system(async (c) => {
      const companies = (await c.query<{ id: string }>('SELECT id FROM companies')).rows;
      for (const { id } of companies) {
        await emitCompany(c, id);
        for (const d of (await c.query<DepartmentRow>('SELECT * FROM departments WHERE tenant_id = $1', [id])).rows) await emitDepartment(c, d);
        for (const u of (await c.query<UserRow>('SELECT * FROM users WHERE tenant_id = $1', [id])).rows) await emitUser(c, u);
      }
      return companies.length;
    });
    console.log(`Đã phát lại dữ liệu của ${n} công ty.`);
  } else if (command === 'retry') {
    const relay = new OutboxRelay(db, Object.values(queues));
    for (const q of relay.queues) {
      const failed = await q.getFailed();
      for (const job of failed) await job.retry();
      console.log(`${q.name}: chạy lại ${failed.length} sự kiện.`);
    }
    await relay.close();
  } else if (command === 'reset-link' && arg) {
    const token = await db.system(async (c) => {
      const u = (await c.query<UserRow>("SELECT * FROM users WHERE email = $1 AND status = 'active'", [arg.trim().toLowerCase()])).rows[0];
      return u && createLink(c, { id: u.id, tenantId: u.tenant_id }, 'reset');
    });
    console.log(token ? `${process.env.PUBLIC_URL}/dat-lai-mat-khau/${token}` : 'Không có người dùng đang hoạt động với email này.');
  } else {
    console.log('Cách dùng: pnpm ops resync | retry | reset-link <email>');
    process.exitCode = 1;
  }
} finally {
  await db.close();
}
