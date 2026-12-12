import { describe, expect, it } from 'vitest';
import { handover, start } from '../src/index';
import { ctx, org, payment, paymentData, Run, step } from './fixtures';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code: string }).code;
  }
  return 'không lỗi';
};
const pay = { ngay_chi: '2026-12-14', chung_tu_chi: ['f9'] };

describe('mẫu thanh toán', () => {
  it('dưới 20 triệu không qua giám đốc', () => {
    const r = new Run(payment(), paymentData(19_999_999));
    expect([r.at, r.waiting]).toEqual(['Quản lý duyệt', ['quanly']]);
    r.press('quanly', 'Đồng ý');
    expect(r.at).toBe('Kế toán kiểm tra');
    r.press('ketoan', 'Đồng ý');
    expect(r.at).toBe('Chi tiền');
    r.press('ketoan', 'Hoàn thành', { data: pay });
    expect([r.state.status, r.state.slots]).toEqual(['completed', []]);
  });
  it('đúng 20 triệu phải qua giám đốc', () => {
    const r = new Run(payment(), paymentData(20_000_000)).press('quanly', 'Đồng ý').press('ketoan', 'Đồng ý');
    expect([r.at, r.waiting]).toEqual(['Giám đốc duyệt', ['giamdoc']]);
  });
  it('từ chối cần lý do và kết thúc phiếu', () => {
    const r = new Run(payment(), paymentData(1));
    expect(code(() => r.press('quanly', 'Từ chối', { reason: '  ' }))).toBe('REASON_REQUIRED');
    r.press('quanly', 'Từ chối', { reason: 'Chưa cần' });
    expect([r.state.status, r.state.nodeId]).toEqual(['rejected', null]);
  });
  it('người không được giao không bấm được', () => {
    expect(code(() => new Run(payment(), paymentData(1)).press('ketoan', 'Đồng ý'))).toBe('NOT_ASSIGNED');
  });
  it('thiếu trường bắt buộc của bước thì không đi tiếp', () => {
    const r = new Run(payment(), paymentData(1)).press('quanly', 'Đồng ý').press('ketoan', 'Đồng ý');
    expect(code(() => r.press('ketoan', 'Hoàn thành'))).toBe('DATA_INVALID');
  });
  it('không cho điền trường ngoài phạm vi của bước', () => {
    expect(code(() => new Run(payment(), paymentData(1)).press('quanly', 'Đồng ý', { data: { so_tien: 5 } }))).toBe('DATA_INVALID');
  });
  it('không làm thay đổi trạng thái đầu vào', () => {
    const r = new Run(payment(), paymentData(1));
    const held = r.state;
    const before = structuredClone(held);
    r.press('quanly', 'Đồng ý');
    expect(held).toEqual(before);
  });
});

describe('trả lại và gửi lại', () => {
  const atAccountant = (amount = 30_000_000) => new Run(payment(), paymentData(amount)).press('quanly', 'Đồng ý');

  it('chỉ bổ sung file thì quản lý không phải duyệt lại', () => {
    const r = atAccountant().press('ketoan', 'Trả lại', { reason: 'Thiếu hóa đơn' });
    expect([r.state.status, r.waiting, r.last.opened?.kind]).toEqual(['needs_info', ['nhanvien'], 'supplement']);
    r.resubmit({ chung_tu: ['f1', 'f2'] });
    expect([r.state.status, r.at]).toEqual(['running', 'Kế toán kiểm tra']);
    expect(r.types).toContain('step_kept');
  });
  it('đổi số tiền thì quản lý duyệt lại, lịch sử ghi vì trường nào', () => {
    const r = atAccountant().press('ketoan', 'Trả lại', { reason: 'Sai tiền' }).resubmit({ so_tien: 35_000_000 });
    expect(r.at).toBe('Quản lý duyệt');
    expect(r.last.history.find((h) => h.type === 'step_redo')?.details).toEqual({ fields: ['Số tiền'] });
  });
  it('trả lại cần lý do nhưng không cần điền đủ trường', () => {
    const r = atAccountant(1).press('ketoan', 'Đồng ý');
    expect(code(() => r.press('ketoan', 'Trả lại'))).toBe('REASON_REQUIRED');
    expect(r.press('ketoan', 'Trả lại', { reason: 'Nhầm' }).state.status).toBe('needs_info');
  });
  it('hạ số tiền xuống dưới ngưỡng thì điều kiện được tính lại', () => {
    const r = atAccountant().press('ketoan', 'Đồng ý').press('giamdoc', 'Trả lại', { reason: 'Giảm đi' });
    r.resubmit({ so_tien: 10_000_000 }).press('quanly', 'Đồng ý').press('ketoan', 'Đồng ý');
    expect(r.at).toBe('Chi tiền');
  });
  it('sau khi trở lại bình thường, bước sau phải xử lý thật', () => {
    const r = atAccountant().press('ketoan', 'Trả lại', { reason: 'x' }).resubmit().press('ketoan', 'Đồng ý');
    expect(r.at).toBe('Giám đốc duyệt');
  });
  it('trả lại lồng nhau quay lại đúng bước đang dở', () => {
    const def = payment();
    const director = step(def, 'Giám đốc duyệt');
    director.buttons.push({ id: 'hoi', label: 'Hỏi kế toán', kind: 'return' });
    def.edges.push({ id: 'e_x', from: director.id, handle: 'hoi', to: step(def, 'Kế toán kiểm tra').id });
    const r = new Run(def, paymentData(30_000_000)).press('quanly', 'Đồng ý').press('ketoan', 'Đồng ý');
    r.press('giamdoc', 'Hỏi kế toán', { reason: 'Rõ hơn' });
    expect(r.at).toBe('Kế toán kiểm tra');
    r.press('ketoan', 'Trả lại', { reason: 'Hỏi người tạo' }).resubmit();
    expect(r.at).toBe('Kế toán kiểm tra');
    expect(r.press('ketoan', 'Đồng ý').at).toBe('Giám đốc duyệt');
  });
});

describe('trường quan trọng để trống lúc duyệt', () => {
  it('điền số tài khoản sau khi quản lý đã duyệt thì quản lý duyệt lại', () => {
    const r = new Run(payment(), paymentData(1)).press('quanly', 'Đồng ý').press('ketoan', 'Trả lại', { reason: 'Thiếu số tài khoản' });
    r.resubmit({ so_tai_khoan: '0123 ACB' });
    expect(r.at).toBe('Quản lý duyệt');
    expect(r.last.history.find((h) => h.type === 'step_redo')?.details).toEqual({ fields: ['Số tài khoản và ngân hàng'] });
  });
  it('trường của bước sau được điền lần đầu không làm mất kết quả bước trước', () => {
    const def = payment();
    def.fields.push({ id: 'ma_chi', label: 'Mã chi', type: 'text', required: true, important: true, fillAt: [step(def, 'Kế toán kiểm tra').id] });
    const back = { id: 'hoi', label: 'Hỏi người tạo', kind: 'return' as const };
    step(def, 'Giám đốc duyệt').buttons.push(back);
    def.edges.push({ id: 'e_h', from: step(def, 'Giám đốc duyệt').id, handle: 'hoi', to: 'start' });
    const r = new Run(def, paymentData(30_000_000)).press('quanly', 'Đồng ý').press('ketoan', 'Đồng ý', { data: { ma_chi: 'C1' } });
    r.press('giamdoc', 'Hỏi người tạo', { reason: 'x' }).resubmit();
    expect(r.at).toBe('Giám đốc duyệt');
  });
});

describe('vòng lặp tự vẽ', () => {
  it('đi tiếp ngược về bước đã qua thì bước đó làm thật lại', () => {
    const def = payment();
    const acc = step(def, 'Kế toán kiểm tra');
    acc.buttons.push({ id: 'lai', label: 'Xem lại giá', kind: 'forward' });
    def.edges.push({ id: 'e_lai', from: acc.id, handle: 'lai', to: step(def, 'Quản lý duyệt').id });
    const r = new Run(def, paymentData(1)).press('quanly', 'Đồng ý').press('ketoan', 'Xem lại giá');
    expect([r.at, r.waiting, r.last.opened?.count]).toEqual(['Quản lý duyệt', ['quanly'], 2]);
    expect(r.press('quanly', 'Đồng ý').at).toBe('Kế toán kiểm tra');
  });
});

describe('nhiều người một bước', () => {
  const two = (mode: 'any' | 'all') => {
    const def = payment();
    Object.assign(step(def, 'Kế toán kiểm tra'), { assignee: { kind: 'users', userIds: ['ketoan', 'ketoan2'] }, mode });
    return new Run(def, paymentData(1)).press('quanly', 'Đồng ý');
  };
  it('một người bất kỳ: người đầu xử lý xong là đi tiếp', () => {
    expect(two('any').press('ketoan2', 'Đồng ý').at).toBe('Chi tiền');
  });
  it('tất cả: chờ đủ người, một người không bấm hai lần được', () => {
    const r = two('all').press('ketoan', 'Đồng ý');
    expect([r.at, r.waiting, r.last.opened]).toEqual(['Kế toán kiểm tra', ['ketoan2'], null]);
    expect(code(() => r.press('ketoan', 'Đồng ý'))).toBe('NOT_ASSIGNED');
    expect(r.press('ketoan2', 'Đồng ý').at).toBe('Chi tiền');
  });
  it('tất cả: B trả lại, không đổi gì quan trọng thì A không duyệt lại', () => {
    const r = two('all').press('ketoan', 'Đồng ý').press('ketoan2', 'Trả lại', { reason: 'Thiếu' }).resubmit({ chung_tu: ['f3'] });
    expect([r.at, r.waiting]).toEqual(['Kế toán kiểm tra', ['ketoan2']]);
  });
  it('tất cả: đổi số tiền thì cả hai duyệt lại', () => {
    const r = two('all').press('ketoan', 'Đồng ý').press('ketoan2', 'Trả lại', { reason: 'Sai' });
    r.resubmit({ so_tien: 2 }).press('quanly', 'Đồng ý');
    expect(r.waiting).toEqual(['ketoan', 'ketoan2']);
  });
  it('tất cả: một người từ chối là từ chối cả phiếu', () => {
    expect(two('all').press('ketoan', 'Đồng ý').press('ketoan2', 'Từ chối', { reason: 'Không' }).state.status).toBe('rejected');
  });
});

describe('tìm người xử lý', () => {
  it('người tạo là người duyệt thì chuyển lên quản lý của họ và ghi lịch sử', () => {
    const def = payment();
    step(def, 'Quản lý duyệt').assignee = { kind: 'users', userIds: ['nhanvien'] };
    const r = new Run(def, paymentData(1));
    expect(r.waiting).toEqual(['quanly']);
    expect(r.types).toContain('replaced');
  });
  it('không có quản lý thì tới người phụ trách, rồi quản trị tham gia sớm nhất', () => {
    expect(new Run(payment(), paymentData(1), ctx({ creatorId: 'giamdoc' })).waiting).toEqual(['ketoan']);
    expect(new Run(payment(), paymentData(1), ctx({ creatorId: 'giamdoc', ownerId: 'giamdoc' })).waiting).toEqual(['admin2']);
  });
  it('trưởng phòng là quản lý mặc định của người trong phòng', () => {
    const c = ctx({ creatorId: 'ketoan2' });
    expect(new Run(payment(), paymentData(1), c).waiting).toEqual(['ketoan']);
  });
  it('không còn ai thì chặn, không tự duyệt', () => {
    const o = org();
    o.users = o.users.filter((u) => u.id === 'giamdoc');
    expect(code(() => start(payment(), paymentData(1), { org: o, creatorId: 'giamdoc', ownerId: 'giamdoc' }))).toBe('NO_ASSIGNEE');
  });
  it('bước nhiều người bỏ người tạo ra, không cần thay', () => {
    const def = payment();
    step(def, 'Quản lý duyệt').assignee = { kind: 'users', userIds: ['nhanvien', 'ketoan2'] };
    expect(new Run(def, paymentData(1)).waiting).toEqual(['ketoan2']);
  });
  it('người bị khóa được thay, kể cả bắc cầu', () => {
    const c = ctx();
    for (const id of ['quanly', 'ketoan2']) c.org.users.find((u) => u.id === id)!.status = 'locked';
    c.org.substitutes = { quanly: 'ketoan2', ketoan2: 'admin2' };
    expect(new Run(payment(), paymentData(1), c).waiting).toEqual(['admin2']);
  });
  it('người mới được mời vẫn nhận việc', () => {
    const c = ctx();
    c.org.users.find((u) => u.id === 'quanly')!.status = 'pending';
    expect(new Run(payment(), paymentData(1), c).waiting).toEqual(['quanly']);
  });
});

describe('làm thay theo ủy quyền', () => {
  const tiep = 'quan_ly_tiep';
  it('ghi người làm thật và người được làm thay', () => {
    const r = new Run(payment(), paymentData(1)).do({ type: 'button', userId: 'quanly', by: 'ketoan2', buttonId: tiep });
    expect(r.at).toBe('Kế toán kiểm tra');
    expect(r.last.history.find((h) => h.type === 'acted')).toMatchObject({ userId: 'ketoan2', details: { onBehalfOf: 'quanly' } });
  });
  it('người tạo không duyệt thay cho phiếu của mình', () => {
    expect(code(() => new Run(payment(), paymentData(1)).do({ type: 'button', userId: 'quanly', by: 'nhanvien', buttonId: tiep }))).toBe('NOT_ALLOWED');
  });
  it('một người không thành hai chữ ký trong bước Tất cả', () => {
    const def = payment();
    Object.assign(step(def, 'Quản lý duyệt'), { mode: 'all', assignee: { kind: 'users', userIds: ['quanly', 'ketoan', 'admin2'] } });
    const press = (r: Run, userId: string, by?: string) => r.do({ type: 'button', userId, by, buttonId: tiep });
    const r = press(new Run(def, paymentData(1)), 'quanly', 'ketoan2');
    expect(code(() => press(r, 'ketoan', 'ketoan2'))).toBe('NOT_ALLOWED');
    expect(code(() => press(r, 'admin2', 'ketoan'))).toBe('NOT_ALLOWED');
  });
});

describe('một người không thành hai chữ ký qua đường vòng', () => {
  const tiep = 'quan_ly_tiep';
  const all = (userIds: string[]) => {
    const def = payment();
    Object.assign(step(def, 'Quản lý duyệt'), { mode: 'all', assignee: { kind: 'users', userIds } });
    return def;
  };
  // ketoan2 đã duyệt thay quanly, còn chờ ketoan.
  const half = (c = ctx()) => new Run(all(['quanly', 'ketoan']), paymentData(1), c).do({ type: 'button', userId: 'quanly', by: 'ketoan2', buttonId: tiep });

  it('đổi người xử lý sang người đã ký thay thì bị từ chối', () => {
    expect(code(() => half().do({ type: 'reassign', userId: 'giamdoc', from: 'ketoan', to: 'ketoan2' }))).toBe('NOT_ALLOWED');
  });
  it('khóa người còn lại và bàn giao cho người đã ký thay: việc sang người khác', () => {
    const c = ctx();
    const r = half(c);
    c.org.users.find((u) => u.id === 'ketoan')!.status = 'locked';
    c.org.substitutes = { ketoan: 'ketoan2' };
    const h = handover(r.def, r.state, 'ketoan', c)!;
    const open = h.state.slots.filter((s) => s.status === 'open').map((s) => s.userId);
    expect(open).toHaveLength(1);
    expect(open).not.toContain('ketoan2');
  });
  it('không còn ai khác: phần ký thay được mở lại, không tính hai lần', () => {
    const c = ctx({ creatorId: 'quanly', ownerId: 'quanly' });
    c.org.users = c.org.users.filter((u) => ['nhanvien', 'quanly', 'ketoan', 'ketoan2'].includes(u.id)).map((u) => ({ ...u, managerId: null, departmentId: null, role: 'member' }));
    const r = new Run(all(['nhanvien', 'ketoan']), paymentData(1), c).do({ type: 'button', userId: 'nhanvien', by: 'ketoan2', buttonId: tiep });
    c.org.users.find((u) => u.id === 'ketoan')!.status = 'locked';
    c.org.substitutes = { ketoan: 'ketoan2' };
    const h = handover(r.def, r.state, 'ketoan', c)!;
    expect(h.state.slots.map((s) => [s.userId, s.status, s.by])).toEqual([['nhanvien', 'open', undefined], ['ketoan2', 'open', undefined]]);
  });
  it('kết quả ký thay không được giữ nếu người ký thay nay là người được giao', () => {
    const c = ctx();
    const r = half(c).press('ketoan', 'Trả lại', { reason: 'x' });
    c.org.users.find((u) => u.id === 'ketoan')!.status = 'locked';
    c.org.substitutes = { ketoan: 'ketoan2' };
    r.resubmit();
    expect(r.waiting.sort()).toEqual(['ketoan2', 'quanly']);
  });
});

describe('thu hồi, hủy, đổi người', () => {
  it('thu hồi được khi chưa ai làm, không được khi đã có bước xong', () => {
    expect(new Run(payment(), paymentData(1)).do({ type: 'withdraw', userId: 'nhanvien' }).state.status).toBe('cancelled');
    const r = new Run(payment(), paymentData(1)).press('quanly', 'Đồng ý');
    expect(code(() => r.do({ type: 'withdraw', userId: 'nhanvien' }))).toBe('NOT_ALLOWED');
  });
  it('đã có bước từng xong thì không thu hồi được, kể cả khi bị trả lại', () => {
    const def = payment();
    step(def, 'Kế toán kiểm tra').buttons.push({ id: 'lui', label: 'Lùi', kind: 'return' });
    def.edges.push({ id: 'e_l', from: step(def, 'Kế toán kiểm tra').id, handle: 'lui', to: step(def, 'Quản lý duyệt').id });
    const r = new Run(def, paymentData(1)).press('quanly', 'Đồng ý').press('ketoan', 'Lùi', { reason: 'x' });
    expect(code(() => r.do({ type: 'withdraw', userId: 'nhanvien' }))).toBe('NOT_ALLOWED');
  });
  it('chỉ người tạo thu hồi được', () => {
    expect(code(() => new Run(payment(), paymentData(1)).do({ type: 'withdraw', userId: 'quanly' }))).toBe('NOT_ALLOWED');
  });
  it('hủy cần lý do', () => {
    const r = new Run(payment(), paymentData(1));
    expect(code(() => r.do({ type: 'cancel', userId: 'ketoan', reason: '' }))).toBe('REASON_REQUIRED');
    expect(r.do({ type: 'cancel', userId: 'ketoan', reason: 'Trùng' }).state.status).toBe('cancelled');
  });
  it('đổi người xử lý, không giao việc duyệt cho người tạo', () => {
    const r = new Run(payment(), paymentData(1));
    expect(code(() => r.do({ type: 'reassign', userId: 'ketoan', from: 'quanly', to: 'nhanvien' }))).toBe('NOT_ALLOWED');
    expect(r.do({ type: 'reassign', userId: 'ketoan', from: 'quanly', to: 'giamdoc' }).waiting).toEqual(['giamdoc']);
  });
  it('phiếu đã xong thì không làm gì thêm được', () => {
    const r = new Run(payment(), paymentData(1)).press('quanly', 'Từ chối', { reason: 'x' });
    expect(code(() => r.do({ type: 'cancel', userId: 'ketoan', reason: 'y' }))).toBe('NOT_ALLOWED');
  });
});
