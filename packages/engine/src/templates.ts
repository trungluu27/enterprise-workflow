import type { Assignee, ConditionNode, Definition, Edge, Field, FlowNode, StepNode } from './types';

export type TemplateKind = 'payment' | 'purchase' | 'leave';
export type TemplateRole = 'director' | 'accountant' | 'buyer' | 'hr';

export const templateCatalog: Record<TemplateKind, { name: string; code: string; description: string; roles: TemplateRole[]; threshold: boolean }> = {
  payment: { name: 'Đề nghị thanh toán', code: 'TT', description: 'Quản lý duyệt, kế toán kiểm tra, giám đốc duyệt khoản lớn, rồi chi tiền.', roles: ['accountant', 'director'], threshold: true },
  purchase: { name: 'Mua hàng', code: 'MH', description: 'Duyệt nhu cầu, lấy báo giá, duyệt khoản lớn, rồi xác nhận nhận hàng.', roles: ['buyer', 'director'], threshold: true },
  leave: { name: 'Nghỉ phép', code: 'NP', description: 'Quản lý duyệt, hành chính ghi nhận.', roles: ['hr'], threshold: false },
};
export const roleNames: Record<TemplateRole, string> = { director: 'Giám đốc', accountant: 'Kế toán', buyer: 'Người mua hàng', hr: 'Hành chính' };

export const START = 'start';
const person = (id: string | undefined): Assignee => ({ kind: 'users', userIds: id ? [id] : [] });

/** Bước mới có sẵn nút. Nút Trả lại nối về người tạo, nút Từ chối nối tới khối Từ chối (nếu có). */
export function newStep(type: 'approve' | 'work', id: string, name: string, at: { x: number; y: number }, rejectedId?: string): { node: StepNode; edges: Edge[] } {
  const buttons: StepNode['buttons'] = [
    { id: `${id}_tiep`, label: type === 'approve' ? 'Đồng ý' : 'Hoàn thành', kind: 'forward' },
    { id: `${id}_tra`, label: 'Trả lại', kind: 'return' },
  ];
  const edges: Edge[] = [{ id: `${id}_tra`, from: id, handle: `${id}_tra`, to: START }];
  if (type === 'approve') {
    buttons.push({ id: `${id}_tuchoi`, label: 'Từ chối', kind: 'reject' });
    if (rejectedId) edges.push({ id: `${id}_tuchoi`, from: id, handle: `${id}_tuchoi`, to: rejectedId });
  }
  return { node: { id, type, name, ...at, assignee: person(undefined), mode: 'any', due: { amount: 1, unit: 'day' }, buttons }, edges };
}

/** Sơ đồ trống: Bắt đầu, Hoàn thành và Từ chối. */
export const blankDefinition = (): Definition => ({
  titleTemplate: 'Phiếu {Nội dung}',
  fields: [{ id: 'noi_dung', label: 'Nội dung', type: 'text', required: true, important: false, fillAt: [START] }],
  nodes: [
    { id: START, type: 'start', x: 0, y: 160 },
    { id: 'xong', type: 'end', result: 'completed', x: 900, y: 160 },
    { id: 'tuchoi', type: 'end', result: 'rejected', x: 900, y: 360 },
  ],
  edges: [],
});

class Builder {
  readonly nodes: FlowNode[] = [{ id: START, type: 'start', x: 0, y: 160 }];
  readonly edges: Edge[] = [];
  step(type: 'approve' | 'work', id: string, name: string, x: number, y: number, assignee: Assignee) {
    const s = newStep(type, id, name, { x, y }, 'tuchoi');
    this.nodes.push({ ...s.node, assignee });
    this.edges.push(...s.edges);
  }
  link(from: string, to: string, handle = from === START ? 'next' : `${from}_tiep`) {
    this.edges.push({ id: `${from}-${handle}`, from, handle, to });
  }
  over(id: string, fieldId: string, value: number, x: number, y: number, yes: string, no: string) {
    const n: ConditionNode = { id, type: 'condition', name: 'Khoản lớn?', x, y, branches: [{ id: `${id}_lon`, fieldId, op: '>=', value }] };
    this.nodes.push(n);
    this.link(id, yes, `${id}_lon`);
    this.link(id, no, 'else');
  }
  ends(x: number) {
    this.nodes.push({ id: 'xong', type: 'end', result: 'completed', x, y: 160 }, { id: 'tuchoi', type: 'end', result: 'rejected', x, y: 420 });
  }
}

const field = (id: string, label: string, type: Field['type'], p: Partial<Field> = {}): Field => ({
  id, label, type, required: true, important: false, fillAt: [START], ...p,
});

export function buildTemplate(kind: TemplateKind, people: Partial<Record<TemplateRole, string>>, threshold = 20_000_000): Definition {
  const b = new Builder();
  const key = { important: true } as const;

  if (kind === 'payment') {
    b.step('approve', 'quan_ly', 'Quản lý duyệt', 260, 160, { kind: 'manager' });
    b.step('approve', 'ke_toan', 'Kế toán kiểm tra', 560, 160, person(people.accountant));
    b.over('khoan_lon', 'so_tien', threshold, 860, 160, 'giam_doc', 'chi_tien');
    b.step('approve', 'giam_doc', 'Giám đốc duyệt', 1120, 20, person(people.director));
    b.step('work', 'chi_tien', 'Chi tiền', 1400, 160, person(people.accountant));
    b.ends(1700);
    b.link(START, 'quan_ly');
    b.link('quan_ly', 'ke_toan');
    b.link('ke_toan', 'khoan_lon');
    b.link('giam_doc', 'chi_tien');
    b.link('chi_tien', 'xong');
    return {
      titleTemplate: 'Thanh toán – {Nhà cung cấp} – {Số tiền}',
      nodes: b.nodes,
      edges: b.edges,
      fields: [
        field('noi_dung', 'Nội dung', 'text'),
        field('nha_cung_cap', 'Nhà cung cấp', 'text', key),
        field('so_tien', 'Số tiền', 'money', key),
        field('hinh_thuc', 'Hình thức', 'select', { ...key, options: ['Chuyển khoản', 'Tiền mặt'] }),
        field('so_tai_khoan', 'Số tài khoản và ngân hàng', 'text', { ...key, required: false }),
        field('han_thanh_toan', 'Hạn thanh toán', 'date', { required: false }),
        field('chung_tu', 'Chứng từ', 'file'),
        field('ngay_chi', 'Ngày chi', 'date', { fillAt: ['chi_tien'] }),
        field('chung_tu_chi', 'Chứng từ chi', 'file', { fillAt: ['chi_tien'] }),
      ],
    };
  }

  if (kind === 'purchase') {
    b.step('approve', 'quan_ly', 'Quản lý duyệt nhu cầu', 260, 160, { kind: 'manager' });
    b.step('work', 'bao_gia', 'Lấy báo giá', 560, 160, person(people.buyer));
    b.over('khoan_lon', 'bang_bao_gia', threshold, 860, 160, 'giam_doc', 'nhan_hang');
    b.step('approve', 'giam_doc', 'Giám đốc duyệt', 1120, 20, person(people.director));
    b.step('work', 'nhan_hang', 'Nhận hàng', 1400, 160, { kind: 'creator' });
    b.ends(1700);
    b.link(START, 'quan_ly');
    b.link('quan_ly', 'bao_gia');
    b.link('bao_gia', 'khoan_lon');
    b.link('giam_doc', 'nhan_hang');
    b.link('nhan_hang', 'xong');
    // Giám đốc trả về người mua để lấy báo giá khác thay vì về người tạo.
    const director = b.nodes.find((n) => n.id === 'giam_doc') as StepNode;
    director.buttons.find((x) => x.kind === 'return')!.label = 'Báo giá lại';
    b.edges.find((e) => e.id === 'giam_doc_tra')!.to = 'bao_gia';
    return {
      titleTemplate: 'Mua hàng – {Lý do}',
      nodes: b.nodes,
      edges: b.edges,
      fields: [
        field('ly_do', 'Lý do', 'text'),
        field('hang_can_mua', 'Hàng cần mua', 'table', { ...key, columns: [{ id: 'ten', label: 'Tên hàng', type: 'text' }, { id: 'so_luong', label: 'Số lượng', type: 'number' }] }),
        field('ngay_can', 'Ngày cần', 'date', { required: false }),
        field('nha_cung_cap', 'Nhà cung cấp', 'text', { ...key, fillAt: ['bao_gia'] }),
        field('bang_bao_gia', 'Bảng báo giá', 'table', {
          ...key, fillAt: ['bao_gia'],
          columns: [
            { id: 'ten', label: 'Tên hàng', type: 'text' },
            { id: 'so_luong', label: 'Số lượng', type: 'number' },
            { id: 'don_gia', label: 'Đơn giá', type: 'money' },
            { id: 'thanh_tien', label: 'Thành tiền', type: 'money', sum: true },
          ],
        }),
        field('file_bao_gia', 'File báo giá', 'file', { required: false, fillAt: ['bao_gia'] }),
        field('ngay_nhan', 'Ngày nhận', 'date', { fillAt: ['nhan_hang'] }),
        field('ghi_chu', 'Ghi chú nhận hàng', 'longtext', { required: false, fillAt: ['nhan_hang'] }),
      ],
    };
  }

  b.step('approve', 'quan_ly', 'Quản lý duyệt', 260, 160, { kind: 'manager' });
  b.step('work', 'hanh_chinh', 'Hành chính ghi nhận', 560, 160, person(people.hr));
  b.ends(860);
  b.link(START, 'quan_ly');
  b.link('quan_ly', 'hanh_chinh');
  b.link('hanh_chinh', 'xong');
  return {
    titleTemplate: 'Nghỉ phép – {Loại nghỉ} – {Từ ngày}',
    nodes: b.nodes,
    edges: b.edges,
    fields: [
      field('loai_nghi', 'Loại nghỉ', 'select', { ...key, options: ['Nghỉ phép năm', 'Nghỉ ốm', 'Nghỉ không lương', 'Khác'] }),
      field('tu_ngay', 'Từ ngày', 'date', key),
      field('den_ngay', 'Đến ngày', 'date', key),
      field('so_ngay', 'Số ngày', 'number', key),
      field('ly_do', 'Lý do', 'longtext', { required: false }),
    ],
  };
}
