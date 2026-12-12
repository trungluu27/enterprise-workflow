import type { StepNode } from '@ew/engine';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, scanDeadlines } from '../src/deadlines';
import { createStorage } from '../src/storage';
import { sweepLocked } from '../src/handover';
import { Harness, type Company, type Person } from './harness';

const h = new Harness();
beforeAll(async () => void (await h.start()));
afterAll(() => h.stop());

const shift = (co: Company, hours: number) =>
  h.test.db.tenant(co.id, (c) =>
    c.query(`UPDATE tasks SET remind_at = remind_at - $1 * interval '1 hour', due_at = due_at - $1 * interval '1 hour', escalate_at = escalate_at - $1 * interval '1 hour'`, [hours]),
  );
const sent = async (co: Company) => (await h.events('notify', co.id)).map((e) => [e.type, e.userIds]);
/** Đặt thẳng các mốc theo số phút so với hiện tại. */
const marks = (co: Company, remind: number, due: number, escalate: number) =>
  h.test.db.tenant(co.id, (c) =>
    c.query(`UPDATE tasks SET remind_at = now() + $1 * interval '1 minute', due_at = now() + $2 * interval '1 minute', escalate_at = now() + $3 * interval '1 minute'`, [remind, due, escalate]),
  );

describe('nhắc hạn', () => {
  it('mỗi mốc gửi đúng một lần dù hai tiến trình cùng quét', async () => {
    const co = await h.company();
    await h.submit(co, await h.process(co));
    const before = (await sent(co)).length;
    const scan = () => Promise.all([scanDeadlines(h.test.db), scanDeadlines(h.test.db)]);
    await marks(co, -1, 60, 120);
    await scan();
    await scan();
    await marks(co, -90, -1, 60);
    await scan();
    await marks(co, -90, -60, -1);
    await scan();
    await scan();
    expect((await sent(co)).slice(before)).toEqual([
      ['due_soon', [co.manager.id]],
      ['overdue', [co.manager.id]],
      ['escalated', [co.accountant.id]],
    ]);
  });
  it('lỡ nhiều mốc khi hệ thống tắt: không nhắc "sắp hết hạn" cho việc đã quá hạn', async () => {
    const co = await h.company();
    await h.submit(co, await h.process(co));
    const before = (await sent(co)).length;
    await shift(co, 24 * 30);
    await scanDeadlines(h.test.db);
    expect((await sent(co)).slice(before).map((x) => x[0])).toEqual(['overdue', 'escalated']);
  });
  it('việc đã xong thì không nhắc', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    await h.press(co.manager, id, 'Từ chối', { reason: 'x' });
    const before = (await sent(co)).length;
    await marks(co, -3, -2, -1);
    await scanDeadlines(h.test.db);
    expect((await sent(co)).length).toBe(before);
  });
});

describe('thông báo theo sự việc', () => {
  it('đúng người, không báo cho người vừa thao tác', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    await h.press(co.manager, id, 'Đồng ý');
    await h.press(co.accountant, id, 'Trả lại', { reason: 'Thiếu' });
    await h.call(co.staff, 'POST', `/tickets/${id}/comments`, { body: 'Đã rõ' });
    await h.call(co.manager, 'POST', `/tickets/${id}/comments`, { body: 'Nhanh nhé' });
    await h.call(co.boss, 'POST', `/tickets/${id}/cancel`, { reason: 'Thôi' });
    expect(await sent(co)).toEqual([
      ['task_assigned', [co.manager.id]],
      ['task_assigned', [co.accountant.id]],
      ['returned', [co.staff.id]],
      ['commented', [co.staff.id]],
      ['cancelled', [co.staff.id]],
    ]);
  });
});

describe('trả lại về một bước giữa', () => {
  it('người nhận được báo lý do', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co, 'payment', (d) => {
      d.edges.find((e) => e.id === 'ke_toan_tra')!.to = 'quan_ly';
    }));
    await h.press(co.manager, id, 'Đồng ý');
    await h.press(co.accountant, id, 'Trả lại', { reason: 'Xem lại giá' });
    expect((await h.events('notify', co.id)).at(-1)).toMatchObject({ type: 'returned', userIds: [co.manager.id], body: 'Trả lại: Xem lại giá' });
  });
});

describe('khóa người và bàn giao', () => {
  const lock = async (co: Company, who: Person, to: Person, owner = to) => {
    await h.event(co.id, 'user.upserted', { ...who.payload, status: 'locked', version: 9 });
    await h.event(co.id, 'user.locked', { userId: who.id, replacementId: to.id, ownerId: owner.id, version: 9 });
  };
  const named = (co: () => Company, ids: () => string[], mode: 'any' | 'all' = 'any') => (d: { nodes: unknown[] }) => {
    Object.assign(d.nodes.find((n) => (n as StepNode).id === 'quan_ly') as StepNode, { mode, assignee: { kind: 'users', userIds: ids() } });
  };
  it('việc đang mở, quy trình phụ trách, bản nháp và phiên bản cũ đều chuyển', async () => {
    let co!: Company;
    co = await h.company();
    const templateId = await h.process(co, 'payment', named(() => co, () => [co.manager.id]));
    const id = await h.submit(co, templateId);
    await lock(co, co.manager, co.other);
    expect((await h.call(co.other, 'GET', '/home')).body.tasks.map((t: any) => t.ticketId)).toEqual([id]);
    expect((await h.press(co.other, id, 'Đồng ý')).status).toBe(200);
    // Phiên bản đã phát hành vẫn ghi tên người cũ, phiếu mới tới người thay.
    const id2 = await h.submit(co, templateId);
    expect((await h.detail(co.other, id2)).body.myTask.name).toBe('Quản lý duyệt');
    const draft = (await h.call(co.accountant, 'GET', `/templates/${templateId}`)).body.draft;
    expect(draft.nodes.find((n: any) => n.id === 'quan_ly').assignee.userIds).toEqual([co.other.id]);

    await lock(co, co.accountant, co.other, co.boss);
    expect((await h.call(co.boss, 'GET', `/users/${co.boss.id}/ownership`)).body.templates).toBe(1);
    expect((await h.call(co.other, 'GET', '/home')).body.tasks.length).toBe(2);
  });
  it('người nhận lại là người tạo phiếu thì việc duyệt chuyển cho người khác', async () => {
    let co!: Company;
    co = await h.company();
    const id = await h.submit(co, await h.process(co, 'payment', named(() => co, () => [co.other.id])));
    await lock(co, co.other, co.staff);
    expect((await h.detail(co.boss, id)).body.tasks.map((t: any) => t.userId)).toEqual([co.manager.id]);
  });
  it('bước Tất cả: người nhận đã duyệt rồi thì phải xác nhận lại, không tự qua', async () => {
    let co!: Company;
    co = await h.company();
    const id = await h.submit(co, await h.process(co, 'payment', named(() => co, () => [co.manager.id, co.other.id], 'all')));
    await h.press(co.manager, id, 'Đồng ý');
    await lock(co, co.other, co.manager);
    const d = (await h.detail(co.manager, id)).body;
    expect([d.nodeName, d.tasks.map((t: any) => t.userId)]).toEqual(['Quản lý duyệt', [co.manager.id]]);
    expect((await h.press(co.manager, id, 'Đồng ý')).body.nodeName).toBe('Kế toán kiểm tra');
  });
  it('người tạo bị khóa khi phiếu chờ bổ sung thì người nhận bổ sung thay', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    await h.press(co.manager, id, 'Trả lại', { reason: 'Thiếu' });
    await lock(co, co.staff, co.other);
    const d = (await h.detail(co.other, id)).body;
    expect(d.myTask.kind).toBe('supplement');
    expect((await h.call(co.other, 'POST', `/tickets/${id}/resubmit`, { taskId: d.myTask.id, data: {} })).body.status).toBe('running');
  });
  it('sự kiện khóa tới trước bản cập nhật người dùng: việc vẫn được bàn giao', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    await h.event(co.id, 'user.locked', { userId: co.manager.id, replacementId: co.other.id, ownerId: co.other.id, version: 9 });
    expect((await h.detail(co.boss, id)).body.tasks.map((t: any) => t.userId)).toEqual([co.other.id]);
  });
  it('sự kiện khóa cũ chạy lại sau khi đã mở khóa thì bị bỏ qua', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    await h.event(co.id, 'user.upserted', { ...co.manager.payload, status: 'active', version: 10 });
    await h.event(co.id, 'user.locked', { userId: co.manager.id, replacementId: co.other.id, ownerId: co.other.id, version: 9 });
    expect((await h.detail(co.boss, id)).body.tasks.map((t: any) => t.userId)).toEqual([co.manager.id]);
  });
  it('khóa người và gửi phiếu cùng lúc: không phiếu nào kẹt ở người bị khóa', async () => {
    const co = await h.company();
    const templateId = await h.process(co);
    const ids = await Promise.all([...Array.from({ length: 6 }, () => h.submit(co, templateId)), lock(co, co.manager, co.other).then(() => '')]);
    for (const id of ids.filter(Boolean)) expect((await h.detail(co.boss, id)).body.tasks.map((t: any) => t.userId)).toEqual([co.other.id]);
  });
  it('lượt quét định kỳ cứu việc còn kẹt ở người bị khóa', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    await h.event(co.id, 'user.upserted', { ...co.manager.payload, status: 'locked', version: 9 });
    await h.test.db.tenant(co.id, (c) => c.query('INSERT INTO substitutes (user_id, tenant_id, replacement_id) VALUES ($1, $2, $3)', [co.manager.id, co.id, co.other.id]));
    await sweepLocked(h.test.db);
    expect((await h.detail(co.boss, id)).body.tasks.map((t: any) => t.userId)).toEqual([co.other.id]);
  });
  it('đồng bộ lại bỏ phòng ban không còn tồn tại', async () => {
    const co = await h.company();
    const [a, b] = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'].map((x) => co.id.slice(0, 24) + x.slice(24));
    for (const id of [a, b]) await h.event(co.id, 'department.upserted', { id, name: id, headId: null, version: 1 });
    await h.event(co.id, 'departments.all', { ids: [a] });
    expect((await h.call(co.boss, 'GET', '/org')).body.departments.map((d: any) => d.id)).toEqual([a]);
  });
  it('mở khóa: việc mới về người cũ, việc đã bàn giao ở lại', async () => {
    let co!: Company;
    co = await h.company();
    const templateId = await h.process(co, 'payment', named(() => co, () => [co.manager.id]));
    const id = await h.submit(co, templateId);
    await lock(co, co.manager, co.other);
    await h.event(co.id, 'user.upserted', { ...co.manager.payload, status: 'active', version: 10 });
    await h.event(co.id, 'user.unlocked', { userId: co.manager.id });
    const id2 = await h.submit(co, templateId);
    expect((await h.detail(co.boss, id)).body.tasks[0].userId).toBe(co.other.id);
    expect((await h.detail(co.boss, id2)).body.tasks[0].userId).toBe(co.manager.id);
  });
});

describe('đang tắc ở đâu', () => {
  it('đếm theo bước, số quá hạn, phiếu chờ lâu nhất; chỉ quy trình mình phụ trách', async () => {
    const co = await h.company();
    const templateId = await h.process(co);
    const first = await h.submit(co, templateId);
    await marks(co, -3, -2, 60);
    await h.submit(co, templateId);
    const back = await h.submit(co, templateId);
    await h.press(co.manager, back, 'Trả lại', { reason: 'x' });
    const r = (await h.call(co.accountant, 'GET', '/reports/stuck')).body;
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ templateId, total: 3, overdue: 1 });
    expect(r[0].steps.map((s: any) => [s.nodeName, s.count, s.overdue])).toEqual([['Quản lý duyệt', 2, 1], ['Chờ bổ sung', 1, 0]]);
    expect(r[0].steps[0]).toMatchObject({ holders: [co.manager.id], oldest: { id: first } });
    expect((await h.call(co.staff, 'GET', '/reports/stuck')).body).toEqual([]);
    expect((await h.call((await h.company()).boss, 'GET', '/reports/stuck')).body).toEqual([]);
  });
});

describe('xuất Excel', () => {
  const sheet = async (who: Person, query = '') => {
    const r = await fetch(`${h.base}/tickets/export${query}`, { headers: { authorization: `Bearer ${who.token}` } });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await r.arrayBuffer());
    return wb.worksheets[0]!;
  };
  it('chỉ có phiếu người đó được xem, kèm cột của form', async () => {
    const co = await h.company();
    const templateId = await h.process(co);
    await h.submit(co, templateId, 24_500_000);
    const ws = await sheet(co.boss, `?templateId=${templateId}`);
    const head = (ws.getRow(1).values as string[]).slice(1);
    expect(head).toEqual(expect.arrayContaining(['Mã phiếu', 'Trạng thái', 'Nhà cung cấp', 'Số tiền']));
    expect(ws.getRow(2).getCell(head.indexOf('Số tiền') + 1).value).toBe(24_500_000);
    expect((await sheet(co.other)).rowCount).toBe(1);
    expect((await sheet((await h.company()).boss)).rowCount).toBe(1);
  });
  it('nội dung bắt đầu bằng dấu = vẫn là chữ, không thành công thức', async () => {
    const co = await h.company();
    const templateId = await h.process(co);
    const made = await h.call(co.staff, 'POST', '/tickets', { templateId });
    await h.call(co.staff, 'POST', `/tickets/${made.body.id}/submit`, { data: { ...(await h.paymentData(co.staff, 1)), nha_cung_cap: '=1+1' } });
    const ws = await sheet(co.boss, `?templateId=${templateId}`);
    const col = (ws.getRow(1).values as string[]).indexOf('Nhà cung cấp');
    expect(ws.getRow(2).getCell(col).value).toBe('=1+1');
  });
});

describe('dọn dẹp', () => {
  it('xóa tệp tải lên mà không gắn vào phiếu nào sau 2 ngày, giữ tệp của phiếu', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    const orphan = (await h.file(co.staff)).body.id;
    await h.test.db.tenant(co.id, (c) => c.query("UPDATE files SET created_at = now() - interval '3 days'"));
    await cleanup(h.test.db, createStorage());
    expect((await h.call(co.staff, 'GET', `/files/${orphan}/link`)).status).toBe(404);
    expect((await h.detail(co.staff, id)).body.files).toHaveLength(1);
  });
});
