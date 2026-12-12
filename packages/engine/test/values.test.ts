import { describe, expect, it } from 'vitest';
import { addWorkingTime, checkData, defaultCalendar, EngineError, formatMoney, parseMoney, parseNumber, reminderTimes, renderTitle, tableSum, workingClock, workingMinutes } from '../src/index';
import { org, payment, paymentData } from './fixtures';

const vn = (s: string) => new Date(`${s}:00+07:00`);
const add = (from: string, amount: number, unit: 'hour' | 'day', cal = defaultCalendar) =>
  addWorkingTime(cal, vn(from), { amount, unit }).toISOString();

describe('giờ làm việc', () => {
  it.each([
    ['2026-12-11T16:00', 1, 'day', '2026-12-14T16:00'],
    ['2026-12-11T11:00', 2, 'hour', '2026-12-11T14:00'],
    ['2026-12-11T12:30', 1, 'hour', '2026-12-11T14:00'],
    ['2026-12-11T22:00', 1, 'hour', '2026-12-14T09:00'],
    ['2026-12-12T09:00', 1, 'day', '2026-12-14T17:00'],
    ['2026-12-14T06:00', 1, 'hour', '2026-12-14T09:00'],
  ] as const)('%s + %d %s = %s', (from, n, unit, to) => {
    expect(add(from, n, unit)).toBe(vn(to).toISOString());
  });
  it('bỏ qua ngày nghỉ', () => {
    const cal = { ...defaultCalendar, holidays: ['2027-01-01'] };
    expect(add('2026-12-31T16:00', 2, 'hour', cal)).toBe(vn('2027-01-04T09:00').toISOString());
  });
  it('không nghỉ trưa thì một ngày dài hơn', () => {
    const cal = { ...defaultCalendar, breakStart: null, breakEnd: null };
    expect(add('2026-12-14T08:00', 1, 'day', cal)).toBe(vn('2026-12-14T17:00').toISOString());
  });
  it('nhắc khi còn 25%, báo người phụ trách sau quá hạn 1 ngày', () => {
    const t = reminderTimes(defaultCalendar, vn('2026-12-14T08:00'), { amount: 1, unit: 'day' });
    expect(t).toEqual({ remindAt: vn('2026-12-14T15:00'), dueAt: vn('2026-12-14T17:00'), escalateAt: vn('2026-12-15T17:00') });
  });
});

describe('số phút làm việc giữa hai mốc', () => {
  it.each([
    ['2026-12-14T09:00', '2026-12-14T11:30', 150],
    ['2026-12-14T11:00', '2026-12-14T14:00', 120],
    ['2026-12-11T16:00', '2026-12-14T09:00', 120],
    ['2026-12-12T09:00', '2026-12-13T18:00', 0],
    ['2026-12-14T09:00', '2026-12-14T09:00', 0],
  ])('%s → %s = %d', (a, b, n) => expect(workingMinutes(defaultCalendar, vn(a), vn(b))).toBe(n));
});

describe('đồng hồ giờ làm việc tính sẵn', () => {
  it('khớp với cách tính từng ngày', () => {
    const cal = { ...defaultCalendar, holidays: ['2026-12-16'] };
    const clock = workingClock(cal, vn('2026-12-01T00:00'), vn('2026-12-31T00:00'));
    for (const [a, b] of [['2026-12-11T16:10', '2026-12-17T12:30'], ['2026-12-12T09:00', '2026-12-13T09:00'], ['2026-12-14T07:00', '2026-12-14T23:00'], ['2026-12-01T08:00', '2026-12-30T17:00']] as const) {
      expect(clock(vn(a), vn(b))).toBe(workingMinutes(cal, vn(a), vn(b)));
    }
  });
});

describe('tiền', () => {
  it.each([['24.500.000', 24_500_000], ['24,500,000 đ', 24_500_000], ['24500000', 24_500_000], [' 1.000 VNĐ', 1000], ['0', 0]])('%s', (s, n) => {
    expect(parseMoney(s)).toBe(n);
  });
  it.each(['24.5', '2.45.000', 'abc', '', '-5', '1.000,5'])('không đoán mò: "%s"', (s) => {
    expect(parseMoney(s)).toBeNull();
  });
  it('hiện theo kiểu Việt Nam', () => {
    expect(formatMoney(24_500_000)).toBe('24.500.000');
  });
});

describe('số', () => {
  it.each([['1,5', 1.5], ['1.500', 1500], ['1.234.567,5', 1234567.5], ['0.125', 0.125], ['1.5', 1.5], ['12', 12], ['-3', -3]])('%s', (s, n) => {
    expect(parseNumber(s)).toBe(n);
  });
  it.each(['', 'abc', '1.2.3', '1,2,3'])('không đoán mò: "%s"', (s) => expect(parseNumber(s)).toBeNull());
});

describe('dữ liệu form', () => {
  const check = (patch: Record<string, unknown>, complete = true) => checkData(payment(), 'start', {}, patch, org(), { complete });
  const fields = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return Object.keys((e as EngineError).fields ?? {}).sort();
    }
    return [];
  };
  it('nhận dữ liệu đúng, chuỗi trống thành không có', () => {
    expect(check({ ...paymentData(5), so_tai_khoan: '  ' })).toEqual({ ...paymentData(5), so_tai_khoan: null });
  });
  it('báo đúng trường sai', () => {
    const bad = { ...paymentData(5), so_tien: '5', hinh_thuc: 'Vàng', han_thanh_toan: '2026-02-30' };
    expect(fields(() => check(bad))).toEqual(['han_thanh_toan', 'hinh_thuc', 'so_tien']);
  });
  it('lưu nháp không đòi đủ trường nhưng vẫn kiểm kiểu', () => {
    expect(check({ so_tien: 5 }, false)).toEqual({ so_tien: 5 });
    expect(fields(() => check({ so_tien: 1.5 }, false))).toEqual(['so_tien']);
  });
  it('bảng bắt buộc phải có dòng; dòng trống bị bỏ; cộng đúng cột', () => {
    const def = payment();
    def.fields.push({ id: 'bang', label: 'Bảng', type: 'table', required: true, important: true, fillAt: ['start'], columns: [{ id: 't', label: 'Tiền', type: 'money', sum: true }] });
    const run = (bang: unknown) => checkData(def, 'start', {}, { ...paymentData(5), bang }, org(), { complete: true });
    expect(fields(() => run([{ t: null }]))).toEqual(['bang']);
    const ok = run([{ t: 2 }, { t: 3 }, {}]);
    expect(ok.bang).toHaveLength(2);
    expect(tableSum(def.fields.at(-1)!, ok.bang)).toBe(5);
  });
  it('tiêu đề điền giá trị thật', () => {
    expect(renderTitle(payment(), paymentData(24_500_000), org())).toBe('Thanh toán – Điện lực – 24.500.000');
  });
});
