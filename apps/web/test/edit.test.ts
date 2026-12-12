import { blankDefinition, buildTemplate, validateDefinition, type ConditionNode, type StepNode } from '@ew/engine';
import { describe, expect, it } from 'vitest';
import { addNode, arrange, canConnect, connect, lockConditionFields, removeNode, renameField, setButtonKind, toggleFill } from '../src/lib/edit';

const people = { director: 'a', accountant: 'b', buyer: 'c', hr: 'd' };
const pay = () => buildTemplate('payment', people);
const target = (d: ReturnType<typeof pay>, from: string, handle: string) => d.edges.find((e) => e.from === from && e.handle === handle)?.to;

describe('vẽ sơ đồ', () => {
  it('từ trang trắng: kéo một bước vào là chỉ còn phải nối hai đường và chọn người', () => {
    let { def, id } = addNode(blankDefinition(), 'approve', { x: 1, y: 1 });
    expect(target(def, id, `${id}_tra`)).toBe('start');
    expect(target(def, id, `${id}_tuchoi`)).toBe('tuchoi');
    def = connect(connect(def, 'start', 'next', id), id, `${id}_tiep`, 'xong');
    expect(validateDefinition(def).map((i) => i.code)).toEqual(['NO_ASSIGNEE']);
  });
  it('thả khối lên đường nối thì chèn vào giữa', () => {
    const before = pay();
    const edge = before.edges.find((e) => e.from === 'quan_ly' && e.to === 'ke_toan')!;
    const { def, id } = addNode(before, 'work', { x: 0, y: 0 }, edge.id);
    expect([target(def, 'quan_ly', 'quan_ly_tiep'), target(def, id, `${id}_tiep`)]).toEqual([id, 'ke_toan']);
  });
  it('thả điều kiện lên đường nối thì nhánh Còn lại đi tiếp như cũ', () => {
    const { def, id } = addNode(pay(), 'condition', { x: 0, y: 0 }, 'quan_ly-quan_ly_tiep');
    expect(target(def, id, 'else')).toBe('ke_toan');
  });
  it('không chèn vào đường trả lại', () => {
    const { def } = addNode(pay(), 'work', { x: 0, y: 0 }, 'quan_ly_tra');
    expect(target(def, 'quan_ly', 'quan_ly_tra')).toBe('start');
  });
  it('mỗi đầu ra chỉ có một đường: nối lại là thay đường cũ', () => {
    const d = connect(pay(), 'quan_ly', 'quan_ly_tiep', 'chi_tien');
    expect(d.edges.filter((e) => e.handle === 'quan_ly_tiep').map((e) => e.to)).toEqual(['chi_tien']);
  });
  it('chặn nối sai ngay khi kéo dây', () => {
    const d = pay();
    expect(canConnect(d, 'quan_ly', 'quan_ly_tiep', 'start')).toBe(false);
    expect(canConnect(d, 'quan_ly', 'quan_ly_tiep', 'tuchoi')).toBe(false);
    expect(canConnect(d, 'quan_ly', 'quan_ly_tuchoi', 'xong')).toBe(false);
    expect(canConnect(d, 'ke_toan', 'ke_toan_tra', 'quan_ly')).toBe(true);
    expect(canConnect(d, 'ke_toan', 'ke_toan_tiep', 'quan_ly')).toBe(true);
    expect(canConnect(d, 'ke_toan', 'ke_toan_tiep', 'khong_co')).toBe(false);
  });
  it('xóa khối thì xóa đường nối và nơi điền liên quan; không xóa được Bắt đầu', () => {
    const d = removeNode(pay(), 'chi_tien');
    expect(d.edges.some((e) => e.from === 'chi_tien' || e.to === 'chi_tien')).toBe(false);
    expect(d.fields.find((f) => f.id === 'ngay_chi')!.fillAt).toEqual([]);
    expect(removeNode(pay(), 'start').nodes.some((n) => n.id === 'start')).toBe(true);
  });
  it('đổi loại nút: bỏ đích không hợp lệ, nối lại tới đích mặc định nếu loại đó có', () => {
    expect(target(setButtonKind(pay(), 'quan_ly', 'quan_ly_tiep', 'reject'), 'quan_ly', 'quan_ly_tiep')).toBe('tuchoi');
    expect(target(setButtonKind(pay(), 'quan_ly', 'quan_ly_tra', 'forward'), 'quan_ly', 'quan_ly_tra')).toBeUndefined();
  });
  it('không sửa dữ liệu gốc', () => {
    const d = pay();
    const copy = structuredClone(d);
    addNode(d, 'work', { x: 0, y: 0 }, 'quan_ly-quan_ly_tiep');
    removeNode(d, 'ke_toan');
    arrange(d);
    expect(d).toEqual(copy);
  });
});

describe('form', () => {
  it('trường quan trọng chuyển nơi điền thay vì thêm nơi thứ hai', () => {
    const d = toggleFill(pay(), 'so_tien', 'chi_tien');
    expect(d.fields.find((f) => f.id === 'so_tien')!.fillAt).toEqual(['chi_tien']);
    expect(toggleFill(pay(), 'chung_tu', 'chi_tien').fields.find((f) => f.id === 'chung_tu')!.fillAt).toEqual(['start', 'chi_tien']);
  });
  it('trường đưa vào điều kiện tự thành bắt buộc và quan trọng', () => {
    const d = pay();
    const f = d.fields.find((x) => x.id === 'so_tien')!;
    Object.assign(f, { required: false, important: false, fillAt: ['start', 'ke_toan'] });
    expect(lockConditionFields(d).fields.find((x) => x.id === 'so_tien')).toMatchObject({ required: true, important: true, fillAt: ['start'] });
  });
  it('đổi tên trường thì tiêu đề phiếu đổi theo', () => {
    expect(renameField(pay(), 'nha_cung_cap', 'Bên bán').titleTemplate).toBe('Thanh toán – {Bên bán} – {Số tiền}');
  });
});

describe('tự sắp xếp', () => {
  it('không có hai khối đè nhau và luồng đi từ trái sang phải', () => {
    for (const kind of ['payment', 'purchase', 'leave'] as const) {
      const d = arrange(buildTemplate(kind, people));
      const at = d.nodes.map((n) => `${n.x},${n.y}`);
      expect(new Set(at).size).toBe(at.length);
      const x = (id: string) => d.nodes.find((n) => n.id === id)!.x;
      expect(x('start')).toBeLessThan(x('quan_ly'));
      expect(x('quan_ly')).toBeLessThan(x('xong'));
    }
  });
  it('vòng lặp không làm treo', () => {
    const d = connect(pay(), 'ke_toan', 'ke_toan_tiep', 'quan_ly');
    expect(arrange(d).nodes).toHaveLength(d.nodes.length);
    const c = d.nodes.find((n): n is ConditionNode => n.type === 'condition')!;
    expect(arrange(connect(d, c.id, 'else', c.id)).nodes).toHaveLength(d.nodes.length);
    expect((d.nodes.find((n) => n.id === 'ke_toan') as StepNode).buttons).toHaveLength(3);
  });
});
