import { blankDefinition, buildTemplate } from '@ew/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Harness } from './harness';

const h = new Harness();
beforeAll(async () => void (await h.start()));
afterAll(() => h.stop());

describe('bản sao tổ chức', () => {
  it('sự kiện cũ tới sau bị bỏ qua', async () => {
    const co = await h.company();
    await h.event(co.id, 'user.upserted', { ...co.staff.payload, name: 'Tên mới', version: 3 });
    await h.event(co.id, 'user.upserted', { ...co.staff.payload, name: 'Tên cũ', version: 2 });
    const org = (await h.call(co.boss, 'GET', '/org')).body;
    expect(org.users.find((u: any) => u.id === co.staff.id).name).toBe('Tên mới');
  });
});

describe('quản lý quy trình', () => {
  it('thành viên không tạo được; người khác không sửa được quy trình không phụ trách', async () => {
    const co = await h.company();
    const body = { name: 'A', code: 'A', definition: blankDefinition() };
    expect((await h.call(co.staff, 'POST', '/templates', body)).status).toBe(403);
    const t = await h.call(co.accountant, 'POST', '/templates', body);
    const d2 = await h.person(co.id, 'Người thiết kế 2', 'designer');
    expect((await h.call(d2, 'PUT', `/templates/${t.body.id}/draft`, { revision: 1, definition: blankDefinition() })).status).toBe(403);
    expect((await h.call(co.boss, 'PUT', `/templates/${t.body.id}/draft`, { revision: 1, definition: blankDefinition() })).status).toBe(200);
  });
  it('hai người sửa cùng lúc: bản lưu sau bị từ chối, không ghi đè', async () => {
    const co = await h.company();
    const t = (await h.call(co.accountant, 'POST', '/templates', { name: 'A', code: 'A', definition: blankDefinition() })).body;
    const first = { ...blankDefinition(), titleTemplate: 'Bản một' };
    expect((await h.call(co.accountant, 'PUT', `/templates/${t.id}/draft`, { revision: 1, definition: first })).body.revision).toBe(2);
    const late = await h.call(co.boss, 'PUT', `/templates/${t.id}/draft`, { revision: 1, definition: blankDefinition() });
    expect([late.status, late.body.code]).toEqual([409, 'STALE_DRAFT']);
    expect((await h.call(co.boss, 'GET', `/templates/${t.id}`)).body.draft.titleTemplate).toBe('Bản một');
  });
  it('sơ đồ lỗi không phát hành được và trả về danh sách lỗi', async () => {
    const co = await h.company();
    const t = (await h.call(co.accountant, 'POST', '/templates', { name: 'A', code: 'A', definition: blankDefinition() })).body;
    const r = await h.call(co.accountant, 'POST', `/templates/${t.id}/publish`, { revision: 1 });
    expect([r.status, r.body.code]).toEqual([400, 'DIAGRAM_INVALID']);
    expect(r.body.details.map((i: any) => i.code)).toContain('UNCONNECTED');
  });
  it('người được giao không thuộc công ty thì không phát hành được', async () => {
    const [co, b] = [await h.company(), await h.company()];
    const def = buildTemplate('payment', { director: b.boss.id, accountant: co.accountant.id });
    const t = (await h.call(co.accountant, 'POST', '/templates', { name: 'A', code: 'A', definition: def })).body;
    const r = await h.call(co.accountant, 'POST', `/templates/${t.id}/publish`, { revision: 1 });
    expect(r.body.details).toContainEqual(expect.objectContaining({ code: 'ASSIGNEE_GONE', nodeId: 'giam_doc' }));
  });
  it('cảnh báo người chưa tham gia nhưng vẫn phát hành', async () => {
    const co = await h.company();
    const p = await h.person(co.id, 'Chờ tham gia', 'member', { status: 'pending', joinedAt: null });
    const def = buildTemplate('payment', { director: p.id, accountant: co.accountant.id });
    const t = (await h.call(co.accountant, 'POST', '/templates', { name: 'A', code: 'A', definition: def })).body;
    const r = await h.call(co.accountant, 'POST', `/templates/${t.id}/publish`, { revision: 1 });
    expect(r.status).toBe(200);
    expect(r.body.warnings.join()).toContain('Chờ tham gia');
  });
  it('phiếu đang chạy giữ phiên bản cũ khi phát hành bản mới', async () => {
    const co = await h.company();
    const templateId = await h.process(co);
    const id = await h.submit(co, templateId);
    const t = (await h.call(co.accountant, 'GET', `/templates/${templateId}`)).body;
    t.draft.nodes.find((n: any) => n.id === 'ke_toan').name = 'Tên mới';
    await h.call(co.accountant, 'PUT', `/templates/${templateId}/draft`, { revision: t.revision, definition: t.draft });
    expect((await h.call(co.accountant, 'POST', `/templates/${templateId}/publish`, { revision: t.revision + 1 })).body.version).toBe(2);
    expect((await h.press(co.manager, id, 'Đồng ý')).body.nodeName).toBe('Kế toán kiểm tra');
    const id2 = await h.submit(co, templateId);
    expect((await h.press(co.manager, id2, 'Đồng ý')).body.nodeName).toBe('Tên mới');
  });
  it('phiên bản đã phát hành không sửa được ở cơ sở dữ liệu', async () => {
    const co = await h.company();
    await h.process(co);
    await expect(h.test.db.tenant(co.id, (c) => c.query("UPDATE template_versions SET definition = '{}'"))).rejects.toThrow(/permission denied/);
  });
  it('tạm dừng chặn phiếu mới, phiếu cũ vẫn chạy', async () => {
    const co = await h.company();
    const templateId = await h.process(co);
    const id = await h.submit(co, templateId);
    expect((await h.call(co.accountant, 'POST', `/templates/${templateId}/pause`, {})).body.status).toBe('paused');
    expect((await h.call(co.staff, 'POST', '/tickets', { templateId })).status).toBe(409);
    expect((await h.press(co.manager, id, 'Đồng ý')).status).toBe(200);
    expect((await h.call(co.accountant, 'POST', `/templates/${templateId}/resume`, {})).body.status).toBe('active');
  });
  it('mã trùng bị từ chối; mã không đổi được sau khi phát hành', async () => {
    const co = await h.company();
    const templateId = await h.process(co);
    expect((await h.call(co.accountant, 'POST', '/templates', { name: 'B', code: 'pay', definition: blankDefinition() })).status).toBe(409);
    expect((await h.call(co.accountant, 'PATCH', `/templates/${templateId}`, { code: 'MOI' })).status).toBe(409);
  });
  it('người phụ trách phải đủ vai trò và đã tham gia', async () => {
    const co = await h.company();
    const templateId = await h.process(co);
    expect((await h.call(co.boss, 'PATCH', `/templates/${templateId}`, { ownerId: co.staff.id })).status).toBe(400);
    expect((await h.call(co.boss, 'PATCH', `/templates/${templateId}`, { ownerId: co.boss.id })).status).toBe(200);
    expect((await h.call(co.boss, 'GET', `/users/${co.boss.id}/ownership`)).body.templates).toBe(1);
  });
  it('định nghĩa sai cấu trúc bị từ chối thay vì làm sập', async () => {
    const co = await h.company();
    const r = await h.call(co.accountant, 'POST', '/templates', { name: 'A', code: 'A', definition: { nodes: 'x' } });
    expect(r.status).toBe(400);
  });
});
