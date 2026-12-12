import { describe, expect, it } from 'vitest';
import { buildTemplate, validateDefinition, type ConditionNode, type Definition } from '../src/index';
import { payment, step } from './fixtures';

const cond = (d: Definition) => d.nodes.find((n) => n.type === 'condition') as ConditionNode;
const end = (d: Definition, result: string) => d.nodes.find((n) => n.type === 'end' && n.result === result)!;
const amount = (d: Definition) => d.fields.find((f) => f.id === 'so_tien')!;
const edge = (d: Definition, from: string, handle: string) => d.edges.find((e) => e.from === from && e.handle === handle)!;
const codes = (change: (d: Definition) => void) => {
  const d = payment();
  change(d);
  return validateDefinition(d).map((i) => i.code);
};

describe('kiểm tra sơ đồ', () => {
  it('ba mẫu có sẵn đều hợp lệ', () => {
    const p = { director: 'a', accountant: 'b', buyer: 'c', hr: 'd' };
    for (const k of ['payment', 'purchase', 'leave'] as const) expect(validateDefinition(buildTemplate(k, p))).toEqual([]);
  });
  it('nút chưa nối, chỉ đúng khối', () => {
    const d = payment();
    const s = step(d, 'Chi tiền');
    d.edges = d.edges.filter((e) => !(e.from === s.id && e.handle === s.buttons[0]!.id));
    expect(validateDefinition(d)).toContainEqual(expect.objectContaining({ code: 'UNCONNECTED', nodeId: s.id }));
  });
  it('nhánh Còn lại chưa nối', () => {
    expect(codes((d) => { d.edges = d.edges.filter((e) => e.handle !== 'else'); })).toContain('UNCONNECTED');
  });
  it('khối không tới được', () => {
    expect(codes((d) => { d.nodes.push({ ...structuredClone(step(d, 'Chi tiền')), id: 'mo_coi' }); })).toContain('UNREACHABLE');
  });
  it('đường cụt: không tới được kết thúc', () => {
    expect(codes((d) => {
      const s = step(d, 'Chi tiền');
      s.buttons = [s.buttons[0]!];
      d.edges = d.edges.filter((e) => e.from !== s.id);
      d.edges.push({ id: 'l', from: s.id, handle: s.buttons[0]!.id, to: s.id });
    })).toEqual(expect.arrayContaining(['DEAD_END', 'NO_COMPLETION']));
  });
  it('vòng lặp chỉ có điều kiện', () => {
    expect(codes((d) => { edge(d, cond(d).id, 'else').to = cond(d).id; })).toContain('CONDITION_LOOP');
  });
  it('hoàn thành mà không qua bước nào', () => {
    expect(codes((d) => {
      edge(d, 'start', 'next').to = cond(d).id;
      edge(d, cond(d).id, 'else').to = end(d, 'completed').id;
    })).toContain('NO_STEP');
  });
  it('trường trong điều kiện có thể chưa được điền', () => {
    expect(codes((d) => { amount(d).fillAt = [step(d, 'Giám đốc duyệt').id]; })).toContain('CONDITION_FIELD_MAYBE_EMPTY');
  });
  it('trường trong điều kiện điền ở bước nằm trên mọi đường thì hợp lệ', () => {
    expect(codes((d) => { amount(d).fillAt = [step(d, 'Kế toán kiểm tra').id]; })).toEqual([]);
  });
  it('bước điền bấm Trả lại thì chưa tính là đã điền', () => {
    expect(codes((d) => {
      const acc = step(d, 'Kế toán kiểm tra');
      const manager = step(d, 'Quản lý duyệt');
      amount(d).fillAt = [acc.id];
      edge(d, 'start', 'next').to = acc.id;
      edge(d, acc.id, acc.buttons.find((b) => b.kind === 'forward')!.id).to = manager.id;
      edge(d, manager.id, manager.buttons.find((b) => b.kind === 'forward')!.id).to = cond(d).id;
      edge(d, acc.id, acc.buttons.find((b) => b.kind === 'return')!.id).to = manager.id;
      manager.buttons.push({ id: 'q', label: 'Quay lại', kind: 'forward' });
      d.edges.push({ id: 'q', from: manager.id, handle: 'q', to: acc.id });
    })).toContain('CONDITION_FIELD_MAYBE_EMPTY');
  });
  it('trường trong điều kiện phải bắt buộc và quan trọng', () => {
    expect(codes((d) => { amount(d).required = false; })).toContain('CONDITION_FIELD_OPTIONAL');
    expect(codes((d) => { amount(d).important = false; })).toContain('CONDITION_FIELD_NOT_IMPORTANT');
  });
  it('trường quan trọng có hai nơi điền', () => {
    expect(codes((d) => { amount(d).fillAt.push(step(d, 'Chi tiền').id); })).toContain('IMPORTANT_MANY_PLACES');
  });
  it('bước Tất cả không có hai nút đi tiếp, không điền trường quan trọng', () => {
    expect(codes((d) => {
      const s = step(d, 'Kế toán kiểm tra');
      s.mode = 'all';
      s.buttons.push({ id: 'b2', label: 'Khác', kind: 'forward' });
      d.edges.push({ id: 'e2', from: s.id, handle: 'b2', to: step(d, 'Chi tiền').id });
      amount(d).fillAt = [s.id];
    })).toEqual(expect.arrayContaining(['ALL_MANY_FORWARD', 'ALL_FILLS_IMPORTANT']));
  });
  it('bước chưa có người làm; người tạo không thể tự duyệt', () => {
    expect(codes((d) => { step(d, 'Chi tiền').assignee = { kind: 'users', userIds: [] }; })).toContain('NO_ASSIGNEE');
    expect(codes((d) => { step(d, 'Quản lý duyệt').assignee = { kind: 'creator' }; })).toContain('CREATOR_APPROVES');
  });
  it('đích của nút trả lại', () => {
    const retarget = (pick: (d: Definition) => string) => codes((d) => {
      const s = step(d, 'Quản lý duyệt');
      edge(d, s.id, s.buttons.find((x) => x.kind === 'return')!.id).to = pick(d);
    });
    expect(retarget((d) => cond(d).id)).toContain('BAD_TARGET');
    expect(retarget((d) => step(d, 'Chi tiền').id)).toContain('RETURN_NOT_BACK');
  });
  it('nút đi tiếp không nối tới kết thúc Từ chối', () => {
    expect(codes((d) => {
      const s = step(d, 'Chi tiền');
      edge(d, s.id, s.buttons[0]!.id).to = end(d, 'rejected').id;
    })).toContain('BAD_TARGET');
  });
  it('tiêu đề nhắc tới trường không tồn tại; nhãn trùng', () => {
    expect(codes((d) => { d.titleTemplate = 'Phiếu {Không có}'; })).toContain('TITLE_UNKNOWN_FIELD');
    expect(codes((d) => { d.titleTemplate = 'Phiếu {}'; })).toContain('TITLE_UNKNOWN_FIELD');
    expect(codes((d) => { d.fields[0]!.label = d.fields[1]!.label; })).toContain('DUPLICATE_LABEL');
  });
  it('sơ đồ hỏng không làm bộ kiểm tra sập', () => {
    const broken = { titleTemplate: '', fields: [], nodes: [], edges: [{ id: 'e', from: 'x', handle: 'y', to: 'z' }] };
    expect(validateDefinition(broken).map((i) => i.code)).toContain('NO_START');
  });
});
