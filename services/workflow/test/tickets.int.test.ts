import { randomUUID } from 'node:crypto';
import type { StepNode } from '@ew/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Harness, type Company } from './harness';

const h = new Harness();
beforeAll(async () => void (await h.start()));
afterAll(() => h.stop());

const setup = async (change?: Parameters<Harness['process']>[2]) => {
  const co = await h.company();
  return { co, templateId: await h.process(co, 'payment', change) };
};
const two = (co: () => Company, mode: 'any' | 'all') => (d: { nodes: unknown[] }) => {
  const s = d.nodes.find((n) => (n as StepNode).id === 'quan_ly') as StepNode;
  Object.assign(s, { mode, assignee: { kind: 'users', userIds: [co().manager.id, co().boss.id] } });
};

describe('chạy phiếu thanh toán', () => {
  it('đi trọn vẹn từ gửi tới hoàn thành', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId, 25_000_000);
    const year = new Date().getFullYear();
    expect((await h.detail(co.staff, id)).body).toMatchObject({ code: `PAY-${year}-0001`, title: 'Thanh toán – Điện lực – 25.000.000', status: 'running', nodeName: 'Quản lý duyệt' });

    expect((await h.call(co.manager, 'GET', '/home')).body.tasks).toHaveLength(1);
    expect((await h.press(co.manager, id, 'Đồng ý')).status).toBe(200);
    expect((await h.press(co.accountant, id, 'Đồng ý')).status).toBe(200);
    expect((await h.press(co.boss, id, 'Đồng ý')).status).toBe(200);
    const proof = await h.file(co.accountant, 'uy-nhiem-chi.png', Buffer.from('89504e470d0a1a0a00', 'hex'));
    const done = await h.press(co.accountant, id, 'Hoàn thành', { data: { ngay_chi: '2026-12-14', chung_tu_chi: [proof.body.id] } });
    expect(done.body.status).toBe('completed');

    const d = (await h.detail(co.staff, id)).body;
    expect(d.files.map((f: any) => f.name).sort()).toEqual(['hoa-don.pdf', 'uy-nhiem-chi.png']);
    expect(d.history.map((x: any) => x.type)).toEqual(expect.arrayContaining(['submitted', 'acted', 'branch', 'completed']));
    expect((await h.call(co.accountant, 'GET', '/home')).body.tasks).toEqual([]);
  });

  it('trả lại để bổ sung file rồi quay thẳng về kế toán', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    await h.press(co.manager, id, 'Đồng ý');
    expect((await h.press(co.accountant, id, 'Trả lại', { reason: 'Thiếu hóa đơn' })).body.status).toBe('needs_info');
    const d = (await h.detail(co.staff, id)).body;
    expect(d.myTask.kind).toBe('supplement');
    const f = await h.file(co.staff, 'bo-sung.pdf');
    const r = await h.call(co.staff, 'POST', `/tickets/${id}/resubmit`, { taskId: d.myTask.id, data: { chung_tu: [...d.data.chung_tu, f.body.id] } });
    expect(r.body).toMatchObject({ status: 'running', nodeName: 'Kế toán kiểm tra' });
  });

  it('việc có thời hạn theo giờ làm việc', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    const t = (await h.detail(co.manager, id)).body.myTask;
    expect(new Date(t.dueAt).getTime()).toBeGreaterThan(new Date(t.openedAt).getTime() + 8 * 3600_000 - 1000);
  });

  it('mã phiếu không trùng khi nhiều người gửi cùng lúc', async () => {
    const { co, templateId } = await setup();
    const ids = await Promise.all(Array.from({ length: 8 }, () => h.submit(co, templateId)));
    const codes = await Promise.all(ids.map(async (id) => (await h.detail(co.staff, id)).body.code as string));
    expect(new Set(codes).size).toBe(8);
    expect(codes.map((c) => Number(c.slice(-4))).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe('bấm đồng thời và gửi trùng', () => {
  it('hai người duyệt cùng lúc: một người được, người kia biết ai đã xử lý', async () => {
    let co!: Company;
    co = await h.company();
    const id = await h.submit(co, await h.process(co, 'payment', two(() => co, 'any')));
    // Cả hai đã mở sẵn màn hình trước khi bấm.
    const open = await Promise.all([co.manager, co.boss].map(async (who) => ({ who, taskId: (await h.detail(who, id)).body.myTask.id })));
    const r = await Promise.all(open.map(({ who, taskId }) => h.call(who, 'POST', `/tickets/${id}/act`, { taskId, buttonId: 'quan_ly_tiep' })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    const lost = r.find((x) => x.status === 409)!;
    expect(lost.body.code).toBe('ALREADY_HANDLED');
    expect(lost.body.message).toMatch(/Phiếu đã được (Quản lý|Giám đốc) xử lý/);
    expect((await h.detail(co.staff, id)).body.nodeName).toBe('Kế toán kiểm tra');
  });

  it('bấm đúp cùng một mã chỉ chuyển bước một lần và trả cùng kết quả', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    const d = (await h.detail(co.manager, id)).body;
    const body = { taskId: d.myTask.id, buttonId: 'quan_ly_tiep' };
    const key = randomUUID();
    const [a, b] = await Promise.all([1, 2].map(() => h.call(co.manager, 'POST', `/tickets/${id}/act`, body, key)));
    expect([a!.status, b!.status]).toEqual([200, 200]);
    expect(a!.body).toEqual(b!.body);
    expect((await h.detail(co.staff, id)).body.history.filter((x: any) => x.type === 'acted')).toHaveLength(1);
  });

  it('mã chống trùng của thao tác lỗi không chặn lần thử lại', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    const key = randomUUID();
    expect((await h.press(co.manager, id, 'Trả lại', {}, key)).status).toBe(400);
    expect((await h.press(co.manager, id, 'Trả lại', { reason: 'Sửa' }, key)).status).toBe(200);
  });
});

describe('mã chống trùng gắn với nội dung', () => {
  it('gửi lại với số tiền khác: báo rõ, không giả vờ đã nhận', async () => {
    const { co, templateId } = await setup();
    const made = await h.call(co.staff, 'POST', '/tickets', { templateId });
    const key = randomUUID();
    const data = await h.paymentData(co.staff, 24_500_000);
    expect((await h.call(co.staff, 'POST', `/tickets/${made.body.id}/submit`, { data }, key)).status).toBe(200);
    const again = await h.call(co.staff, 'POST', `/tickets/${made.body.id}/submit`, { data: { ...data, so_tien: 20_000_000 } }, key);
    expect([again.status, again.body.code]).toEqual([409, 'KEY_REUSED']);
  });
  it('đã Đồng ý rồi bấm Từ chối với cùng mã thì không báo thành công', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    const key = randomUUID();
    const taskId = (await h.detail(co.manager, id)).body.myTask.id;
    expect((await h.call(co.manager, 'POST', `/tickets/${id}/act`, { taskId, buttonId: 'quan_ly_tiep' }, key)).status).toBe(200);
    expect((await h.call(co.manager, 'POST', `/tickets/${id}/act`, { taskId, buttonId: 'quan_ly_tuchoi', reason: 'x' }, key)).body.code).toBe('KEY_REUSED');
  });
});

describe('nháp khi quy trình đổi', () => {
  it('bản mới bỏ một trường thì phiếu nháp cũ vẫn lưu và gửi được', async () => {
    const { co, templateId } = await setup();
    const made = await h.call(co.staff, 'POST', '/tickets', { templateId });
    const data = { ...(await h.paymentData(co.staff, 5)), han_thanh_toan: '2026-12-30' };
    await h.call(co.staff, 'PUT', `/tickets/${made.body.id}/draft`, { data });
    const t = (await h.call(co.accountant, 'GET', `/templates/${templateId}`)).body;
    t.draft.fields = t.draft.fields.filter((f: any) => f.id !== 'han_thanh_toan');
    await h.call(co.accountant, 'PUT', `/templates/${templateId}/draft`, { revision: t.revision, definition: t.draft });
    expect((await h.call(co.accountant, 'POST', `/templates/${templateId}/publish`, { revision: t.revision + 1 })).status).toBe(200);
    expect((await h.detail(co.staff, made.body.id)).body.data.han_thanh_toan).toBeUndefined();
    expect((await h.call(co.staff, 'PUT', `/tickets/${made.body.id}/draft`, { data })).status).toBe(200);
    expect((await h.call(co.staff, 'POST', `/tickets/${made.body.id}/submit`, { data })).status).toBe(200);
  });
});

describe('ai xem và làm được gì', () => {
  it('người ngoài cuộc và công ty khác nhận 404', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    const b = await h.company();
    for (const who of [co.other, b.boss]) {
      expect((await h.detail(who, id)).status).toBe(404);
      expect((await h.call(who, 'POST', `/tickets/${id}/act`, { taskId: randomUUID(), buttonId: 'quan_ly_tiep' })).status).toBe(404);
      expect((await h.call(who, 'POST', `/tickets/${id}/comments`, { body: 'x' })).status).toBe(404);
      expect((await h.call(who, 'GET', '/tickets?scope=all')).body.items).toEqual([]);
    }
    expect((await h.call(b.boss, 'GET', `/templates/${templateId}`)).status).toBe(404);
    expect((await h.call(b.boss, 'POST', '/tickets', { templateId })).status).toBe(404);
  });
  it('người tạo, người phụ trách, quản trị xem được', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    for (const who of [co.staff, co.accountant, co.boss, co.manager]) expect((await h.detail(who, id)).status).toBe(200);
  });
  it('được nhắc tên thì xem được từ đó', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    const r = await h.call(co.manager, 'POST', `/tickets/${id}/comments`, { body: 'Nhờ xem giúp', mentions: [co.other.id] });
    expect(r.status).toBe(201);
    expect((await h.detail(co.other, id)).status).toBe(200);
    expect(await h.events('notify', co.id)).toContainEqual(expect.objectContaining({ type: 'mentioned', userIds: [co.other.id] }));
  });
  it('phiếu nháp chỉ người tạo thấy', async () => {
    const { co, templateId } = await setup();
    const made = await h.call(co.staff, 'POST', '/tickets', { templateId });
    expect((await h.detail(co.boss, made.body.id)).status).toBe(404);
  });
  it('không điền được trường của bước khác', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    const r = await h.press(co.manager, id, 'Đồng ý', { data: { so_tien: 1 } });
    expect([r.status, r.body.code]).toEqual([400, 'DATA_INVALID']);
  });
  it('chỉ phòng ban được phép mới tạo được phiếu', async () => {
    const { co, templateId } = await setup();
    const deptId = randomUUID();
    await h.event(co.id, 'department.upserted', { id: deptId, name: 'Kho', headId: null, version: 1 });
    expect((await h.call(co.accountant, 'PATCH', `/templates/${templateId}`, { departmentIds: [deptId] })).status).toBe(200);
    expect((await h.call(co.staff, 'POST', '/tickets', { templateId })).status).toBe(403);
    expect((await h.call(co.staff, 'GET', '/templates/startable')).body).toEqual([]);
    await h.event(co.id, 'user.upserted', { ...co.staff.payload, departmentId: deptId, version: 2 });
    expect((await h.call(co.staff, 'POST', '/tickets', { templateId })).status).toBe(201);
  });
  it('người bị khóa bị chặn ngay dù phiên còn hạn', async () => {
    const { co } = await setup();
    await h.event(co.id, 'user.upserted', { ...co.staff.payload, status: 'locked', version: 2 });
    expect((await h.call(co.staff, 'GET', '/home')).status).toBe(401);
  });
});

describe('thu hồi, hủy, đổi người, tạo lại', () => {
  it('người tạo thu hồi; người khác không', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    expect((await h.call(co.manager, 'POST', `/tickets/${id}/withdraw`, {})).status).toBe(403);
    expect((await h.call(co.staff, 'POST', `/tickets/${id}/withdraw`, {})).body.status).toBe('cancelled');
    expect((await h.call(co.manager, 'GET', '/home')).body.tasks).toEqual([]);
  });
  it('chỉ người phụ trách và quản trị đổi người, hủy', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    const move = { from: co.manager.id, to: co.other.id };
    expect((await h.call(co.staff, 'POST', `/tickets/${id}/reassign`, move)).status).toBe(403);
    expect((await h.call(co.accountant, 'POST', `/tickets/${id}/reassign`, move)).status).toBe(200);
    expect((await h.call(co.other, 'GET', '/home')).body.tasks).toHaveLength(1);
    expect((await h.call(co.manager, 'GET', '/home')).body.tasks).toEqual([]);
    expect((await h.call(co.boss, 'POST', `/tickets/${id}/cancel`, { reason: '' })).status).toBe(400);
    expect((await h.call(co.boss, 'POST', `/tickets/${id}/cancel`, { reason: 'Trùng' })).body.status).toBe('cancelled');
  });
  it('tạo lại chép dữ liệu, không chép file', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId, 7);
    const r = await h.call(co.staff, 'POST', `/tickets/${id}/copy`, {});
    const d = (await h.detail(co.staff, r.body.id)).body;
    expect(d).toMatchObject({ status: 'draft', data: { so_tien: 7, nha_cung_cap: 'Điện lực' } });
    expect(d.data.chung_tu).toBeUndefined();
  });
});

describe('tệp', () => {
  it('tải xuống bằng đường dẫn có hạn, đúng nội dung; người ngoài không lấy được', async () => {
    const { co, templateId } = await setup();
    const id = await h.submit(co, templateId);
    const f = (await h.detail(co.staff, id)).body.files[0];
    expect((await h.call(co.other, 'GET', `/files/${f.id}/link`)).status).toBe(404);
    expect((await h.call((await h.company()).boss, 'GET', `/files/${f.id}/link`)).status).toBe(404);
    const link = await h.call(co.manager, 'GET', `/files/${f.id}/link`);
    expect((await h.call(null, 'GET', `/files/download?token=${link.body.token}`)).body).toContain('%PDF');
    expect((await h.call(null, 'GET', '/files/download?token=abc')).status).toBe(403);
  });
  it('chặn loại lạ, đuôi giả và quá 20MB', async () => {
    const { co } = await setup();
    expect((await h.file(co.staff, 'a.exe', Buffer.from('MZ'))).status).toBe(400);
    expect((await h.file(co.staff, 'a.pdf', Buffer.from('<html>'))).status).toBe(400);
    expect((await h.file(co.staff, 'a.pdf', Buffer.alloc(21 * 1024 * 1024, '%PDF'))).status).toBe(413);
  });
  it('không gắn được tệp của người khác vào phiếu mình', async () => {
    const { co, templateId } = await setup();
    const f = await h.file(co.other);
    const made = await h.call(co.staff, 'POST', '/tickets', { templateId });
    const data = { ...(await h.paymentData(co.staff, 1)), chung_tu: [f.body.id] };
    expect((await h.call(co.staff, 'POST', `/tickets/${made.body.id}/submit`, { data })).body.code).toBe('DATA_INVALID');
  });
});

describe('lịch sử', () => {
  it('tài khoản ứng dụng không sửa, không xóa được', async () => {
    const { co } = await setup();
    await expect(h.test.db.tenant(co.id, (c) => c.query("UPDATE history SET reason = 'x'"))).rejects.toThrow(/permission denied/);
    await expect(h.test.db.tenant(co.id, (c) => c.query('DELETE FROM history'))).rejects.toThrow(/permission denied/);
  });
});
