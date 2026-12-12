import { randomUUID } from 'node:crypto';
import type { StepNode } from '@ew/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanDeadlines } from '../src/deadlines';
import { scanReports } from '../src/work-reports';
import { Harness, type Company, type Person } from './harness';

const h = new Harness();
beforeAll(async () => void (await h.start()));
afterAll(() => h.stop());

const vnToday = (shift = 0) => new Date(Date.now() + 7 * 3600_000 + shift * 86_400_000).toISOString().slice(0, 10);
const png = Buffer.from('89504e470d0a1a0a0000', 'hex');
const set = (co: Company, sql: string, args: unknown[] = []) => h.test.db.tenant(co.id, (c) => c.query(sql, args));

describe('ủy quyền', () => {
  const delegate = (co: Company, from: Person, to: Person, p: object = {}) =>
    h.call(from, 'POST', '/delegations', { delegateId: to.id, startsOn: vnToday(), endsOn: vnToday(3), ...p });

  it('người được ủy quyền thấy việc đang chờ, duyệt thay, lịch sử ghi cả hai', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    expect((await h.detail(co.other, id)).status).toBe(404);
    expect((await delegate(co, co.manager, co.other)).status).toBe(201);
    const home = (await h.call(co.other, 'GET', '/home')).body.tasks;
    expect(home.map((t: any) => [t.ticketId, t.onBehalfOf])).toEqual([[id, co.manager.id]]);
    expect((await h.press(co.other, id, 'Đồng ý')).body.nodeName).toBe('Kế toán kiểm tra');
    const d = (await h.detail(co.staff, id)).body;
    expect(d.history.find((x: any) => x.type === 'acted')).toMatchObject({ userId: co.other.id, details: { onBehalfOf: co.manager.id } });
    expect((await h.detail(co.other, id)).status).toBe(200);
  });
  it('người vắng vẫn tự duyệt được; người thay bấm sau thì được báo', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    await delegate(co, co.manager, co.other);
    const taskId = (await h.detail(co.other, id)).body.myTask.id;
    expect((await h.press(co.manager, id, 'Đồng ý')).status).toBe(200);
    const late = await h.call(co.other, 'POST', `/tickets/${id}/act`, { taskId, buttonId: 'quan_ly_tiep' });
    expect([late.status, late.body.code]).toEqual([409, 'ALREADY_HANDLED']);
    expect(late.body.message).toContain('Quản lý');
  });
  it('chưa tới ngày, hết hạn hoặc đã hủy thì không làm thay được', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    const d = await delegate(co, co.manager, co.other, { startsOn: vnToday(1), endsOn: vnToday(2) });
    expect((await h.detail(co.other, id)).status).toBe(404);
    await set(co, 'UPDATE delegations SET starts_on = $1, ends_on = $2', [vnToday(-3), vnToday(-1)]);
    expect((await h.detail(co.other, id)).status).toBe(404);
    await set(co, 'UPDATE delegations SET ends_on = $1', [vnToday()]);
    expect((await h.detail(co.other, id)).status).toBe(200);
    expect((await h.call(co.manager, 'POST', `/delegations/${d.body.id}/cancel`, {})).status).toBe(200);
    expect((await h.detail(co.other, id)).status).toBe(404);
  });
  it('người tạo phiếu không duyệt phiếu của mình bằng cách nhận ủy quyền', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    await delegate(co, co.manager, co.staff);
    expect((await h.call(co.staff, 'GET', '/home')).body.tasks).toEqual([]);
    expect((await h.detail(co.staff, id)).body.myTask).toBeNull();
    const taskId = (await h.detail(co.manager, id)).body.myTask.id;
    expect((await h.call(co.staff, 'POST', `/tickets/${id}/act`, { taskId, buttonId: 'quan_ly_tiep' })).status).toBe(409);
    expect((await h.detail(co.manager, id)).body.nodeName).toBe('Quản lý duyệt');
  });
  it('bước Tất cả: một người không thành hai chữ ký', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co, 'payment', (d) => {
      Object.assign(d.nodes.find((n) => n.id === 'quan_ly') as StepNode, { mode: 'all', assignee: { kind: 'users', userIds: [co.manager.id, co.accountant.id] } });
    }));
    await delegate(co, co.manager, co.other);
    await delegate(co, co.accountant, co.other);
    expect((await h.press(co.other, id, 'Đồng ý')).status).toBe(200);
    expect((await h.detail(co.other, id)).body.myTask).toBeNull();
    expect((await h.detail(co.staff, id)).body.nodeName).toBe('Quản lý duyệt');
  });
  it('thông báo việc mới và nhắc hạn gửi cho cả hai', async () => {
    const co = await h.company();
    await delegate(co, co.manager, co.other);
    await h.submit(co, await h.process(co));
    await set(co, "UPDATE tasks SET remind_at = now() - interval '1 minute', due_at = now() + interval '1 hour', escalate_at = now() + interval '1 day'");
    await scanDeadlines(h.test.db);
    const sent = (await h.events('notify', co.id)).filter((e) => ['task_assigned', 'due_soon'].includes(e.type));
    expect(sent.map((e) => [e.type, e.userIds])).toEqual([
      ['task_assigned', [co.manager.id]], ['task_assigned', [co.other.id]], ['due_soon', [co.manager.id]], ['due_soon', [co.other.id]],
    ]);
    expect(sent[1].body).toContain('thay Quản lý');
  });
  it('không báo "Chờ bạn" cho người không được làm thay', async () => {
    const co = await h.company();
    await delegate(co, co.manager, co.staff);
    await h.submit(co, await h.process(co));
    expect((await h.events('notify', co.id)).filter((e) => e.type === 'task_assigned').map((e) => e.userIds)).toEqual([[co.manager.id]]);
  });
  it('báo cho người được chọn; người nhận bị khóa thì hủy ủy quyền và báo người vắng', async () => {
    const co = await h.company();
    await delegate(co, co.manager, co.other);
    const of = async (type: string) => (await h.events('notify', co.id)).filter((e) => e.type === type).map((e) => e.userIds);
    expect(await of('delegated')).toEqual([[co.other.id]]);
    await h.event(co.id, 'user.upserted', { ...co.other.payload, status: 'locked', version: 9 });
    await h.event(co.id, 'user.locked', { userId: co.other.id, replacementId: co.boss.id, ownerId: co.boss.id, version: 9 });
    expect((await h.call(co.manager, 'GET', '/delegations')).body).toEqual([]);
    expect((await of('delegation_ended')).flat()).toContain(co.manager.id);
  });
  it('từ chối khoảng chồng nhau, người không hợp lệ; quản trị tạo hộ, người khác thì không', async () => {
    const co = await h.company();
    expect((await delegate(co, co.manager, co.manager)).status).toBe(400);
    expect((await delegate(co, co.manager, (await h.company()).boss)).status).toBe(400);
    expect((await delegate(co, co.manager, co.other, { startsOn: vnToday(3), endsOn: vnToday(1) })).status).toBe(400);
    expect((await delegate(co, co.manager, co.other)).status).toBe(201);
    expect((await delegate(co, co.manager, co.boss)).status).toBe(409);
    expect((await delegate(co, co.staff, co.boss, { userId: co.accountant.id })).status).toBe(403);
    expect((await delegate(co, co.boss, co.other, { userId: co.accountant.id })).status).toBe(201);
  });
});

describe('ảnh chữ ký', () => {
  const save = (who: Person, body = png) => h.call(who, 'PUT', '/me/signature', body);
  it('phiếu giữ đúng ảnh lúc duyệt, đổi chữ ký sau đó không ảnh hưởng', async () => {
    const co = await h.company();
    const first = (await save(co.manager)).body.id;
    const id = await h.submit(co, await h.process(co));
    await h.press(co.manager, id, 'Đồng ý');
    const second = (await save(co.manager)).body.id;
    expect(second).not.toBe(first);
    const acted = (await h.detail(co.staff, id)).body.history.find((x: any) => x.type === 'acted');
    expect(acted.signatureId).toBe(first);
    await h.call(co.manager, 'DELETE', '/me/signature');
    expect((await h.call(co.manager, 'GET', '/me/signature')).body.id).toBeNull();
    expect((await h.call(co.staff, 'GET', `/tickets/${id}/signatures/${first}`)).status).toBe(200);
  });
  it('người ngoài phiếu không xem được; chữ ký chưa dùng trên phiếu cũng không lấy được qua phiếu', async () => {
    const co = await h.company();
    const sig = (await save(co.manager)).body.id;
    const unused = (await save(co.boss)).body.id;
    const id = await h.submit(co, await h.process(co));
    await h.press(co.manager, id, 'Đồng ý');
    expect((await h.call(co.other, 'GET', `/tickets/${id}/signatures/${sig}`)).status).toBe(404);
    expect((await h.call((await h.company()).boss, 'GET', `/tickets/${id}/signatures/${sig}`)).status).toBe(404);
    expect((await h.call(co.staff, 'GET', `/tickets/${id}/signatures/${unused}`)).status).toBe(404);
  });
  it('làm thay thì dùng chữ ký của người làm thay', async () => {
    const co = await h.company();
    await save(co.manager);
    const own = (await save(co.other)).body.id;
    const id = await h.submit(co, await h.process(co));
    await h.call(co.manager, 'POST', '/delegations', { delegateId: co.other.id, startsOn: vnToday(), endsOn: vnToday() });
    await h.press(co.other, id, 'Đồng ý');
    expect((await h.detail(co.staff, id)).body.history.find((x: any) => x.type === 'acted').signatureId).toBe(own);
  });
  it('chỉ nhận PNG, JPG tới 1 MB', async () => {
    const co = await h.company();
    expect((await save(co.staff, Buffer.from('<svg>'))).status).toBe(400);
    expect((await save(co.staff, Buffer.concat([png, Buffer.alloc(1024 * 1024)]))).status).toBe(400);
  });
});

describe('báo cáo ngày', () => {
  // Thứ Hai 14/12/2026, 9 giờ sáng giờ Việt Nam.
  const at = (time: string, day = '2026-12-14') => new Date(`${day}T${time}:00+07:00`);
  async function team(p: object = {}) {
    const co = await h.company();
    const deptId = randomUUID();
    await h.event(co.id, 'department.upserted', { id: deptId, name: 'Kinh doanh', headId: co.manager.id, version: 1 });
    for (const who of [co.staff, co.other, co.manager]) await h.event(co.id, 'user.upserted', { ...who.payload, departmentId: deptId, version: 2 });
    const r = await h.call(co.manager, 'PUT', `/work-reports/settings/${deptId}`, { enabled: true, frequency: 'day', dueTime: '17:00', dueWeekday: 5, ...p });
    expect(r.status).toBe(200);
    await set(co, "UPDATE report_settings SET enabled_at = '2026-01-01'");
    return { co, deptId };
  }
  const mine = async (who: Person) => (await h.call(who, 'GET', '/work-reports/mine')).body.items;

  it('tạo cho mọi người trừ trưởng phòng, chạy lại không trùng, ngày nghỉ không tạo', async () => {
    const { co } = await team();
    await scanReports(h.test.db, at('09:00', '2026-12-13'));
    expect(await mine(co.staff)).toEqual([]);
    await scanReports(h.test.db, at('09:00'));
    await scanReports(h.test.db, at('09:01'));
    expect(await mine(co.staff)).toEqual([expect.objectContaining({ periodStart: '2026-12-14', periodEnd: '2026-12-14', status: 'pending', dueAt: at('17:00').toISOString() })]);
    expect(await mine(co.other)).toHaveLength(1);
    expect(await mine(co.manager)).toEqual([]);
  });
  it('nhắc trước 1 giờ, báo người quên và báo trưởng phòng một tin gộp, mỗi thứ một lần', async () => {
    const { co } = await team();
    await scanReports(h.test.db, at('09:00'));
    const id = (await mine(co.other))[0].id;
    expect((await h.call(co.other, 'POST', `/work-reports/${id}/submit`, { done: 'Gọi khách', blocked: '', plan: 'Gửi báo giá' })).status).toBe(200);
    for (const t of ['16:05', '16:06', '17:01', '17:02']) await scanReports(h.test.db, at(t));
    const sent = (await h.events('notify', co.id)).map((e) => [e.type, e.userIds]);
    expect(sent).toEqual([['report_due', [co.staff.id]], ['report_missed', [co.staff.id]], ['report_missing', [co.manager.id]]]);
    expect((await h.events('notify', co.id)).at(-1).body).toContain('1 người chưa nộp');
  });
  it('phiếu đã xử lý được điền sẵn, bỏ bớt được, chốt khi nộp', async () => {
    const { co } = await team();
    const templateId = await h.process(co);
    const [a, b] = [await h.submit(co, templateId), await h.submit(co, templateId)];
    for (const id of [a, b]) {
      await h.call(co.accountant, 'POST', `/tickets/${id}/reassign`, { from: co.manager.id, to: co.other.id });
      await h.press(co.other, id, 'Đồng ý');
    }
    await set(co, `INSERT INTO work_reports (tenant_id, user_id, department_id, period_start, period_end, due_at, covers_from) SELECT $1, $2, department_id, $3, $3, now() + interval '1 hour', now() - interval '1 day' FROM report_settings`, [co.id, co.other.id, vnToday()]);
    const id = (await mine(co.other))[0].id;
    expect((await h.call(co.other, 'GET', `/work-reports/${id}`)).body.items.map((x: any) => x.ticketId).sort()).toEqual([a, b].sort());
    await h.call(co.other, 'POST', `/work-reports/${id}/submit`, { done: 'x', blocked: '', plan: '', excluded: [a], shown: [a, b] });
    const seen = (await h.call(co.manager, 'GET', `/work-reports/team?departmentId=${(await h.call(co.manager, 'GET', '/work-reports/departments')).body[0].id}&date=${vnToday()}`)).body;
    expect(seen.reports.find((r: any) => r.userId === co.other.id).items.map((x: any) => x.ticketId)).toEqual([b]);
    expect(seen.reports.find((r: any) => r.userId === co.other.id).excluded).toEqual([]);
  });
  it('phiếu người nộp chưa thấy trên màn hình thì không tự lọt vào báo cáo', async () => {
    const { co } = await team();
    const id = await h.submit(co, await h.process(co));
    await set(co, `INSERT INTO work_reports (tenant_id, user_id, department_id, period_start, period_end, due_at, covers_from) SELECT $1, $2, department_id, $3, $3, now() + interval '1 hour', now() - interval '1 day' FROM report_settings`, [co.id, co.staff.id, vnToday()]);
    await h.call(co.accountant, 'POST', `/tickets/${id}/reassign`, { from: co.manager.id, to: co.other.id });
    await set(co, 'UPDATE work_reports SET user_id = $1', [co.other.id]);
    await h.press(co.other, id, 'Đồng ý');
    const report = (await mine(co.other))[0].id;
    await h.call(co.other, 'POST', `/work-reports/${report}/submit`, { done: 'x', blocked: '', plan: '', shown: [] });
    expect((await h.call(co.manager, 'GET', `/work-reports/${report}`)).body.items).toEqual([]);
  });
  it('nháp giữ được; nộp muộn được ghi nhận; quá hạn rồi thì không sửa bản đã nộp', async () => {
    const { co } = await team();
    await scanReports(h.test.db, at('09:00'));
    const id = (await mine(co.staff))[0].id;
    expect((await h.call(co.staff, 'PUT', `/work-reports/${id}/draft`, { done: 'Dở dang', blocked: '', plan: '' })).status).toBe(200);
    expect((await h.call(co.staff, 'GET', `/work-reports/${id}`)).body.done).toBe('Dở dang');
    await set(co, "UPDATE work_reports SET due_at = now() - interval '1 hour'");
    expect((await h.call(co.staff, 'POST', `/work-reports/${id}/submit`, { done: 'Xong', blocked: '', plan: '' })).body).toMatchObject({ status: 'submitted', late: true });
    expect((await h.call(co.staff, 'POST', `/work-reports/${id}/submit`, { done: 'Sửa', blocked: '', plan: '' })).status).toBe(409);
  });
  it('báo cáo trống bị từ chối', async () => {
    const { co } = await team();
    await scanReports(h.test.db, at('09:00'));
    expect((await h.call(co.staff, 'POST', `/work-reports/${(await mine(co.staff))[0].id}/submit`, { done: ' ', blocked: '', plan: 'x' })).status).toBe(400);
  });
  it('chỉ người nộp, trưởng phòng và quản trị đọc được; chỉ trưởng phòng và quản trị cài được', async () => {
    const { co, deptId } = await team();
    await scanReports(h.test.db, at('09:00'));
    const id = (await mine(co.staff))[0].id;
    for (const who of [co.staff, co.manager, co.boss]) expect((await h.call(who, 'GET', `/work-reports/${id}`)).status).toBe(200);
    for (const who of [co.other, (await h.company()).boss]) expect((await h.call(who, 'GET', `/work-reports/${id}`)).status).toBe(404);
    expect((await h.call(co.staff, 'GET', `/work-reports/team?departmentId=${deptId}&date=2026-12-14`)).status).toBe(404);
    expect((await h.call(co.staff, 'PUT', `/work-reports/settings/${deptId}`, { enabled: false, frequency: 'day', dueTime: '17:00', dueWeekday: 5 })).status).toBe(403);
    expect((await h.call(co.manager, 'POST', `/work-reports/${id}/submit`, { done: 'giả', blocked: '', plan: '' })).status).toBe(404);
  });
  const setup = { enabled: true, frequency: 'day', dueTime: '17:00', dueWeekday: 5 };
  // Giờ hạn tính theo đồng hồ thật vì cài đặt so với thời điểm hiện tại; dùng hạn ngày mai cho ổn định.
  const tomorrow = (co: Company, extra = '') => set(co, `UPDATE work_reports SET due_at = now() + interval '1 day'${extra}`);
  it('lưu lại cài đặt như cũ không đụng tới báo cáo đang viết', async () => {
    const { co, deptId } = await team();
    await scanReports(h.test.db, at('09:00'));
    const id = (await mine(co.staff))[0].id;
    await tomorrow(co);
    await h.call(co.manager, 'PUT', `/work-reports/settings/${deptId}`, setup);
    expect((await h.call(co.staff, 'PUT', `/work-reports/${id}/draft`, { done: 'Đang viết', blocked: '', plan: '' })).status).toBe(200);
  });
  it('tắt báo cáo: giữ chữ đã viết, không nhắc, không báo thiếu; bật lại thì dùng tiếp', async () => {
    const { co, deptId } = await team();
    await scanReports(h.test.db, at('09:00'));
    const id = (await mine(co.staff))[0].id;
    await h.call(co.staff, 'PUT', `/work-reports/${id}/draft`, { done: 'Dở', blocked: '', plan: '' });
    await tomorrow(co);
    await h.call(co.manager, 'PUT', `/work-reports/settings/${deptId}`, { ...setup, enabled: false });
    await set(co, "UPDATE work_reports SET due_at = '2026-12-14T10:00:00Z'");
    await scanReports(h.test.db, at('16:30'));
    await scanReports(h.test.db, at('18:00'));
    expect(await h.events('notify', co.id)).toEqual([]);
    expect((await h.call(co.staff, 'GET', '/home')).body.reports).toEqual([]);
    await h.call(co.manager, 'PUT', `/work-reports/settings/${deptId}`, setup);
    await set(co, "UPDATE report_settings SET enabled_at = '2026-01-01'");
    await scanReports(h.test.db, at('09:30'));
    expect((await h.call(co.staff, 'GET', `/work-reports/${id}`)).body).toMatchObject({ id, done: 'Dở', dueAt: at('17:00').toISOString() });
    expect(await mine(co.staff)).toHaveLength(1);
  });
  it('chuyển phòng giữa kỳ: báo cáo đi theo người, trưởng phòng cũ không đọc được', async () => {
    const { co, deptId } = await team();
    const b = randomUUID();
    await h.event(co.id, 'department.upserted', { id: b, name: 'Kho', headId: co.accountant.id, version: 1 });
    await h.call(co.accountant, 'PUT', `/work-reports/settings/${b}`, setup);
    await set(co, "UPDATE report_settings SET enabled_at = '2026-01-01'");
    await scanReports(h.test.db, at('09:00'));
    const id = (await mine(co.staff))[0].id;
    await h.call(co.staff, 'PUT', `/work-reports/${id}/draft`, { done: 'Viết dở', blocked: '', plan: '' });
    await h.event(co.id, 'user.upserted', { ...co.staff.payload, departmentId: b, version: 3 });
    await scanReports(h.test.db, at('10:00'));
    expect((await mine(co.staff)).map((r: any) => [r.id, r.departmentId])).toEqual([[id, b]]);
    expect((await h.call(co.manager, 'GET', `/work-reports/${id}`)).status).toBe(404);
    expect((await h.call(co.accountant, 'GET', `/work-reports/${id}`)).status).toBe(200);
    await scanReports(h.test.db, at('17:01'));
    const missing = (await h.events('notify', co.id)).filter((e) => e.type === 'report_missing');
    expect(missing.map((e) => [e.userIds[0], e.body]).sort()).toEqual([[co.manager.id, 'Kinh doanh: 1 người chưa nộp báo cáo'], [co.accountant.id, 'Kho: 1 người chưa nộp báo cáo']].sort());
    expect(deptId).not.toBe(b);
  });
  it('lên làm trưởng phòng giữa kỳ thì không còn nợ báo cáo', async () => {
    const { co, deptId } = await team();
    await scanReports(h.test.db, at('09:00'));
    await h.event(co.id, 'department.upserted', { id: deptId, name: 'Kinh doanh', headId: co.staff.id, version: 2 });
    await scanReports(h.test.db, at('17:01'));
    expect((await h.events('notify', co.id)).filter((e) => e.type === 'report_missed').map((e) => e.userIds)).toEqual([[co.other.id]]);
  });
  it('báo cáo tuần hạn thứ Hai gồm việc của tuần trước; thứ Hai nghỉ thì lùi về thứ Sáu', async () => {
    const { co } = await team({ frequency: 'week', dueWeekday: 1, dueTime: '09:00' });
    await scanReports(h.test.db, at('10:00', '2026-12-16'));
    expect((await mine(co.staff))[0]).toMatchObject({ periodStart: '2026-12-15', periodEnd: '2026-12-21', dueAt: at('09:00', '2026-12-21').toISOString() });
    const next = await team({ frequency: 'week', dueWeekday: 1, dueTime: '09:00' });
    await set(next.co, `UPDATE org_companies SET calendar = jsonb_set(calendar, '{holidays}', '["2026-12-21"]')`);
    await scanReports(h.test.db, at('10:00', '2026-12-16'));
    expect((await mine(next.co.staff))[0].dueAt).toBe(at('09:00', '2026-12-18').toISOString());
  });
  it('phiếu xử lý sau khi đã nộp được tính vào kỳ sau', async () => {
    const { co } = await team();
    const id = await h.submit(co, await h.process(co));
    await h.call(co.accountant, 'POST', `/tickets/${id}/reassign`, { from: co.manager.id, to: co.other.id });
    await h.press(co.other, id, 'Đồng ý');
    const add = (start: string, due: string, from: string, sent: string | null) =>
      set(co, `INSERT INTO work_reports (tenant_id, user_id, department_id, period_start, period_end, due_at, covers_from, submitted_at, items) SELECT $1, $2, department_id, $3, $3, now() + $4::interval, now() + $5::interval, now() + $6::interval, '[]' FROM report_settings`, [co.id, co.other.id, start, due, from, sent]);
    await add(vnToday(), '1 hour', '-1 day', '-1 minute');
    await add(vnToday(1), '1 day', '1 hour', null);
    await set(co, "UPDATE tasks SET closed_at = now() - interval '30 seconds' WHERE done_by = $1", [co.other.id]);
    const open = (await mine(co.other)).find((r: any) => r.status === 'pending');
    expect((await h.call(co.other, 'GET', `/work-reports/${open.id}`)).body.items.map((x: any) => x.ticketId)).toEqual([id]);
  });
  it('hạn nộp 00:00 bị từ chối', async () => {
    const { co, deptId } = await team();
    expect((await h.call(co.manager, 'PUT', `/work-reports/settings/${deptId}`, { ...setup, dueTime: '00:00' })).status).toBe(400);
  });
  it('báo cáo tuần: hạn thứ Sáu, thứ Sáu nghỉ lễ thì lùi về thứ Năm', async () => {
    const { co } = await team({ frequency: 'week' });
    await scanReports(h.test.db, at('09:00'));
    expect((await mine(co.staff))[0]).toMatchObject({ periodStart: '2026-12-12', periodEnd: '2026-12-18', dueAt: at('17:00', '2026-12-18').toISOString() });
    const next = await team({ frequency: 'week' });
    await set(next.co, `UPDATE org_companies SET calendar = jsonb_set(calendar, '{holidays}', '["2026-12-18"]')`);
    await scanReports(h.test.db, at('09:00'));
    expect((await mine(next.co.staff))[0].dueAt).toBe(at('17:00', '2026-12-17').toISOString());
  });
  it('trang chủ hiện báo cáo còn phải nộp', async () => {
    const { co } = await team();
    await scanReports(h.test.db, at('09:00'));
    expect((await h.call(co.staff, 'GET', '/home')).body.reports).toHaveLength(1);
  });
});

describe('thống kê', () => {
  const get = (who: Person, q = '') => h.call(who, 'GET', `/reports/summary?from=${vnToday(-7)}&to=${vnToday()}${q}`);
  it('đếm đúng việc, đúng hạn, đang chờ, trả lại; tính cho người thực sự làm', async () => {
    const co = await h.company();
    const templateId = await h.process(co);
    const [a, b] = [await h.submit(co, templateId), await h.submit(co, templateId)];
    await h.press(co.manager, a, 'Đồng ý');
    await set(co, "UPDATE tasks SET due_at = opened_at - interval '1 hour' WHERE status = 'open' AND user_id = $1", [co.manager.id]);
    await h.call(co.manager, 'POST', '/delegations', { delegateId: co.other.id, startsOn: vnToday(), endsOn: vnToday() });
    await h.press(co.other, b, 'Đồng ý');
    await h.press(co.accountant, a, 'Trả lại', { reason: 'x' });
    const r = (await get(co.boss)).body;
    expect(r.tickets).toMatchObject({ submitted: 2, completed: 0, rejected: 0 });
    const person = (id: string) => r.people.find((p: any) => p.userId === id);
    expect(person(co.manager.id)).toMatchObject({ done: 1, withDue: 1, onTime: 1 });
    expect(person(co.other.id)).toMatchObject({ done: 1, withDue: 1, onTime: 0 });
    expect(person(co.accountant.id)).toMatchObject({ done: 1, open: 1 });
    expect(r.steps.find((s: any) => s.name === 'Kế toán kiểm tra')).toMatchObject({ done: 1, returned: 1 });
    expect(r.trend.at(-1)).toMatchObject({ submitted: 2, completed: 0 });
  });
  it('phạm vi: người phụ trách thấy quy trình mình, trưởng phòng thấy nhân viên mình, người khác không thấy gì', async () => {
    const co = await h.company();
    const id = await h.submit(co, await h.process(co));
    await h.press(co.manager, id, 'Đồng ý');
    const deptId = randomUUID();
    await h.event(co.id, 'department.upserted', { id: deptId, name: 'P', headId: co.other.id, version: 1 });
    await h.event(co.id, 'user.upserted', { ...co.manager.payload, departmentId: deptId, version: 2 });
    const people = async (who: Person) => (await get(who)).body.people.map((p: any) => p.userId);
    expect((await people(co.accountant)).sort()).toEqual([co.accountant.id, co.manager.id].sort());
    expect(await people(co.other)).toEqual([co.manager.id]);
    expect(await people(co.staff)).toEqual([]);
    expect((await get((await h.company()).boss)).body.people).toEqual([]);
  });
  it('trưởng phòng vai trò Thành viên cũng có danh sách quy trình để lọc, chỉ gồm quy trình nhân viên mình tham gia', async () => {
    const co = await h.company();
    const used = await h.process(co);
    await h.process(co, 'leave');
    await h.submit(co, used);
    await h.event(co.id, 'user.upserted', { ...co.manager.payload, managerId: co.other.id, version: 2 });
    expect((await get(co.other)).body.templates.map((t: any) => t.id)).toEqual([used]);
  });
  it('khoảng thời gian sai hoặc quá 1 năm bị từ chối', async () => {
    const co = await h.company();
    expect((await h.call(co.boss, 'GET', '/reports/summary?from=2026-02-01&to=2026-01-01')).status).toBe(400);
    expect((await h.call(co.boss, 'GET', '/reports/summary?from=2024-01-01&to=2026-01-01')).status).toBe(400);
  });
});
