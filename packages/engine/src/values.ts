import { EngineError, type Column, type Data, type Definition, type Field, type Org } from './types';

/** Đọc số tiền VNĐ. Dấu chấm/phẩy chỉ được là dấu ngăn nghìn; không rõ ràng thì trả về null thay vì đoán. */
export function parseMoney(text: string): number | null {
  const s = text.trim().replace(/\s*(đ|₫|vnđ|vnd|đồng)$/i, '').replace(/\s/g, '');
  if (!/^(\d+|\d{1,3}(\.\d{3})+|\d{1,3}(,\d{3})+)$/.test(s)) return null;
  const n = Number(s.replace(/[.,]/g, ''));
  return Number.isSafeInteger(n) ? n : null;
}
/** Đọc số kiểu Việt Nam: dấu phẩy là thập phân, dấu chấm ngăn nghìn. "0.125" và "1.5" vẫn hiểu là số lẻ. */
export function parseNumber(text: string): number | null {
  const s = text.trim();
  const plain = /^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(s) ? s.replaceAll('.', '').replace(',', '.') : s.replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(plain) && Number.isFinite(Number(plain)) ? Number(plain) : null;
}
export const formatMoney = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
export const formatNumber = (n: number) => {
  const [int = '0', frac] = String(n).split('.');
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (frac ? `,${frac}` : '');
};
export const formatDate = (iso: string) => iso.split('-').reverse().join('/');

export function isDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
}

export type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);

export function tableSum(field: Field, value: unknown): number {
  const col = field.columns?.find((c) => c.sum);
  if (!col || !Array.isArray(value)) return 0;
  return value.reduce((n: number, r) => n + (isRow(r) && typeof r[col.id] === 'number' ? (r[col.id] as number) : 0), 0);
}

/** Giá trị dùng để so sánh trong điều kiện. */
export const comparable = (field: Field, value: unknown) => (field.type === 'table' ? tableSum(field, value) : value);

export const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

export const same = (a: unknown, b: unknown): boolean => {
  if (isEmpty(a) && isEmpty(b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isRow(a) && isRow(b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));
  return a === b;
};

const MONEY_MAX = 999_999_999_999_999;

/** Chuẩn hóa một giá trị; ném chuỗi lỗi tiếng Việt nếu sai kiểu. */
function scalar(type: Field['type'] | Column['type'], v: unknown): unknown {
  if (typeof v === 'string') v = v.trim();
  if (isEmpty(v)) return null;
  switch (type) {
    case 'text':
    case 'longtext': {
      const max = type === 'text' ? 500 : 10_000;
      if (typeof v !== 'string') throw 'Phải là chữ.';
      if (v.length > max) throw `Tối đa ${max} ký tự.`;
      return v;
    }
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) throw 'Phải là số.';
      return v;
    case 'money':
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MONEY_MAX) throw 'Số tiền không hợp lệ.';
      return v;
    case 'date':
      if (!isDate(v)) throw 'Ngày không hợp lệ.';
      return v;
    default:
      return v;
  }
}

function normalize(field: Field, v: unknown, org: Org): unknown {
  if (isEmpty(v)) return null;
  switch (field.type) {
    case 'select':
      if (typeof v !== 'string' || !field.options?.includes(v)) throw 'Hãy chọn một giá trị trong danh sách.';
      return v;
    case 'person':
      if (!org.users.some((u) => u.id === v)) throw 'Người này không có trong công ty.';
      return v;
    case 'file':
      if (!Array.isArray(v) || v.length > 20 || v.some((x) => typeof x !== 'string')) throw 'Tệp không hợp lệ (tối đa 20 tệp).';
      return v;
    case 'table': {
      if (!Array.isArray(v) || !v.every(isRow)) throw 'Bảng không hợp lệ.';
      if (v.length > 200) throw 'Bảng tối đa 200 dòng.';
      const rows: Row[] = [];
      v.forEach((r, i) => {
        const row: Row = {};
        for (const c of field.columns ?? []) {
          try {
            row[c.id] = scalar(c.type, r[c.id]);
          } catch (e) {
            throw `Dòng ${i + 1}, ${c.label}: ${e as string}`;
          }
        }
        if (Object.values(row).some((x) => !isEmpty(x))) rows.push(row);
      });
      return rows.length ? rows : null;
    }
    default:
      return scalar(field.type, v);
  }
}

/** Kiểm tra dữ liệu gửi lên ở một khối và trộn vào dữ liệu hiện có. Trường ngoài phạm vi của khối bị từ chối. */
export function checkData(def: Definition, nodeId: string, current: Data, patch: Data, org: Org, opts: { complete: boolean }): Data {
  const fillable = def.fields.filter((f) => f.fillAt.includes(nodeId));
  const errors: Record<string, string> = {};
  const next = { ...current };
  for (const [id, v] of Object.entries(patch)) {
    const field = fillable.find((f) => f.id === id);
    if (!field) {
      errors[id] = 'Bạn không được điền trường này ở bước hiện tại.';
      continue;
    }
    try {
      next[id] = normalize(field, v, org);
    } catch (e) {
      if (typeof e !== 'string') throw e;
      errors[id] = e;
    }
  }
  if (opts.complete) {
    for (const f of fillable) if (f.required && !errors[f.id] && isEmpty(next[f.id])) errors[f.id] = 'Bắt buộc điền.';
  }
  if (Object.keys(errors).length) {
    const label = (id: string) => def.fields.find((f) => f.id === id)?.label ?? id;
    const list = Object.entries(errors).map(([id, m]) => `${label(id)}: ${m}`);
    throw new EngineError('DATA_INVALID', list.join(' '), errors);
  }
  return next;
}

export function displayValue(field: Field, v: unknown, org: Pick<Org, 'users'>): string {
  if (isEmpty(v)) return '';
  switch (field.type) {
    case 'money':
      return formatMoney(v as number);
    case 'number':
      return formatNumber(v as number);
    case 'date':
      return formatDate(v as string);
    case 'person':
      return org.users.find((u) => u.id === v)?.name ?? '';
    case 'table':
      return field.columns?.some((c) => c.sum) ? formatMoney(tableSum(field, v)) : `${(v as unknown[]).length} dòng`;
    case 'file':
      return `${(v as unknown[]).length} tệp`;
    default:
      return String(v);
  }
}

export const titleTokens = (template: string) => [...template.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!.trim());

export function renderTitle(def: Definition, data: Data, org: Pick<Org, 'users'>): string {
  return def.titleTemplate
    .replace(/\{([^{}]+)\}/g, (_, label: string) => {
      const f = def.fields.find((x) => x.label === label.trim());
      return (f && displayValue(f, data[f.id], org)) || '…';
    })
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}
