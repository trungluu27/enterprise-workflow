'use client';
import {
  displayValue, formatMoney, formatNumber, isEmpty, parseMoney, parseNumber, tableSum,
  type Column, type Data, type Definition, type Field, type OrgUser,
} from '@ew/engine';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, errorText } from '@/lib/api';
import type { FileInfo } from '@/lib/types';
import { Button, cx, Labeled, TextArea, TextInput, useToast } from './kit';

type A11y = { id?: string; 'aria-invalid'?: true; 'aria-describedby'?: string; 'aria-label'?: string };

/** Ô tiền: tự thêm dấu chấm ngăn nghìn. Nội dung dán vào mà không rõ ràng (ví dụ 24.5) thì báo, không đoán. */
export function MoneyInput({ value, onChange, ...a11y }: A11y & { value: number | null; onChange: (v: number | null) => void }) {
  const [problem, setProblem] = useState('');
  return (
    <>
      <span className="relative block">
        <input
          {...a11y}
          className="input pr-9 text-right tabular-nums"
          inputMode="numeric"
          autoComplete="off"
          value={value === null ? '' : formatMoney(value)}
          onPaste={(e) => {
            e.preventDefault();
            const text = e.clipboardData.getData('text');
            const n = parseMoney(text);
            setProblem(n === null ? `Không đọc được số tiền "${text.slice(0, 30)}". Hãy gõ lại.` : '');
            if (n !== null) onChange(n);
          }}
          onChange={(e) => {
            setProblem('');
            const digits = e.target.value.replace(/\D/g, '').slice(0, 15);
            onChange(digits ? Number(digits) : null);
          }}
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-muted" aria-hidden>đ</span>
      </span>
      {problem && <span role="alert" className="mt-1 block text-sm text-stamp">{problem}</span>}
    </>
  );
}

/** Ô số: nhận dấu phẩy thập phân kiểu Việt Nam. */
export function NumberInput({ value, onChange, ...a11y }: A11y & { value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : formatNumber(value));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) setText(value === null ? '' : formatNumber(value));
    last.current = value;
  }, [value]);
  const bad = text.trim() !== '' && parseNumber(text) === null;
  return (
    <>
      <input
        {...a11y} className="input text-right tabular-nums" inputMode="decimal" autoComplete="off" value={text} aria-invalid={bad || a11y['aria-invalid']}
        onChange={(e) => { setText(e.target.value); last.current = parseNumber(e.target.value); onChange(last.current); }}
        onBlur={() => value !== null && setText(formatNumber(value))}
      />
      {bad && <span role="alert" className="mt-1 block text-sm text-stamp">Chỉ nhập số, ví dụ 1,5.</span>}
    </>
  );
}

const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);

export function FileLink({ file }: { file: FileInfo }) {
  const toast = useToast();
  const open = async () => {
    // Mở tab trước khi chờ mạng để trình duyệt không chặn cửa sổ mới.
    const tab = window.open('', '_blank');
    try {
      const { token } = await api<{ token: string }>('workflow', `/files/${file.id}/link`);
      const url = `/api/workflow/files/download?token=${encodeURIComponent(token)}`;
      if (tab) { tab.opener = null; tab.location.href = url; } else location.href = url;
    } catch (e) {
      tab?.close();
      toast(errorText(e), 'bad');
    }
  };
  return (
    <button type="button" onClick={open} className="inline-flex max-w-full items-center gap-2 rounded-md border border-line bg-paper px-3 py-1.5 text-left hover:bg-desk">
      <span className="min-w-0 truncate font-medium text-pen">{file.name}</span>
      <span className="shrink-0 text-sm text-muted">{size(file.size)}</span>
    </button>
  );
}

/** Đếm số ô đang tải tệp; chỉ hết bận khi mọi ô đều xong. */
export function useUploading() {
  const [count, setCount] = useState(0);
  const onBusy = useCallback((busy: boolean) => setCount((n) => n + (busy ? 1 : -1)), []);
  return { uploading: count > 0, onBusy };
}

export type Upload = (file: File) => Promise<FileInfo>;
export const uploadFile: Upload = async (file) => {
  if (file.size > 20 * 1024 * 1024) throw new ApiError(413, 'TOO_LARGE', `${file.name} lớn hơn 20 MB.`);
  return api<FileInfo>('workflow', `/files?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
};

export function FilePicker({ files, onAdd, onRemove, upload, onBusy, ...a11y }: A11y & { files: FileInfo[]; onAdd: (f: FileInfo) => void; onRemove: (id: string) => void; upload: Upload; onBusy?: (busy: boolean) => void }) {
  const [busy, setBusy] = useState(0);
  const toast = useToast();
  const add = async (list: FileList) => {
    const all = [...list];
    setBusy(all.length);
    onBusy?.(true);
    for (const f of all) {
      try {
        onAdd(await upload(f));
      } catch (e) {
        toast(`${f.name}: ${errorText(e)}`, 'bad');
      }
      setBusy((n) => n - 1);
    }
    onBusy?.(false);
  };
  return (
    <div className="space-y-2">
      {files.map((f) => (
        <div key={f.id} className="flex items-center gap-1">
          <FileLink file={f} />
          <button type="button" aria-label={`Bỏ ${f.name}`} onClick={() => onRemove(f.id)} className="grid size-9 shrink-0 place-items-center rounded-md text-lg text-muted hover:bg-desk">×</button>
        </div>
      ))}
      <label className={cx('flex min-h-11 items-center justify-center rounded-md border border-dashed px-3 font-medium text-pen focus-within:outline-2 focus-within:outline-pen hover:bg-pen-soft', a11y['aria-invalid'] ? 'border-stamp' : 'border-pen/50')}>
        <input {...a11y} type="file" multiple className="sr-only" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx" disabled={busy > 0} onChange={(e) => { if (e.target.files?.length) void add(e.target.files); e.target.value = ''; }} />
        {busy > 0 ? `Đang tải lên, còn ${busy} tệp` : 'Chọn tệp hoặc chụp ảnh'}
      </label>
    </div>
  );
}

type Row = Record<string, unknown>;
function TableInput({ field, value, onChange }: { field: Field; value: Row[]; onChange: (v: Row[]) => void }) {
  const cols = field.columns ?? [];
  const rows = value.length ? value : [{}];
  const set = (i: number, id: string, v: unknown) => onChange(rows.map((r, j) => (j === i ? { ...r, [id]: v } : r)));
  const cell = (c: Column, r: Row, i: number) => {
    const label = `${c.label}, dòng ${i + 1}`;
    const v = r[c.id];
    if (c.type === 'money') return <MoneyInput aria-label={label} value={(v as number) ?? null} onChange={(n) => set(i, c.id, n)} />;
    if (c.type === 'number') return <NumberInput aria-label={label} value={(v as number) ?? null} onChange={(n) => set(i, c.id, n)} />;
    return <input aria-label={label} className="input" type={c.type === 'date' ? 'date' : 'text'} value={(v as string) ?? ''} onChange={(e) => set(i, c.id, e.target.value || null)} />;
  };
  return (
    <div>
      <div className="space-y-3 sm:overflow-x-auto sm:rounded-md sm:border sm:border-line">
        <div className="sm:min-w-[560px]">
          <div className="hidden gap-2 border-b border-line bg-desk px-2 py-2 text-sm font-medium sm:grid" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0,1fr)) 36px` }}>
            {cols.map((c) => <span key={c.id}>{c.label}</span>)}
          </div>
          {rows.map((r, i) => (
            <div key={i} className="mb-3 grid gap-2 rounded-md border border-line p-3 sm:m-0 sm:rounded-none sm:border-0 sm:p-2 sm:[grid-template-columns:var(--cols)]" style={{ '--cols': `repeat(${cols.length}, minmax(0,1fr)) 36px` } as React.CSSProperties}>
              {cols.map((c) => <div key={c.id}><span className="mb-1 block text-sm font-medium sm:hidden">{c.label}</span>{cell(c, r, i)}</div>)}
              <button type="button" aria-label={`Xóa dòng ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))} className="min-h-10 rounded-md text-muted hover:bg-desk"><span className="sm:hidden">Xóa dòng này</span><span className="hidden text-lg sm:inline">×</span></button>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <Button small onClick={() => onChange([...rows, {}])}>Thêm dòng</Button>
        {cols.some((c) => c.sum) && <p className="font-medium tabular-nums">Cộng: {formatMoney(tableSum(field, value))} đ</p>}
      </div>
    </div>
  );
}

interface FieldsProps {
  def: Definition;
  nodeId: string;
  data: Data;
  onChange: (data: Data) => void;
  errors?: Record<string, string>;
  users: OrgUser[];
  files: FileInfo[];
  onFile: (f: FileInfo) => void;
  upload?: Upload;
  onBusy?: (busy: boolean) => void;
}
/** Các trường được điền ở một khối. */
export function FormFields({ def, nodeId, data, onChange, errors: reported = {}, users, files, onFile, upload = uploadFile, onBusy }: FieldsProps) {
  // Nhiều tệp tải xong gần nhau cần bản dữ liệu mới nhất, không phải bản lúc render.
  const latest = useRef(data);
  latest.current = data;
  const set = (id: string, v: unknown) => {
    latest.current = { ...latest.current, [id]: v };
    onChange(latest.current);
  };
  // Ô đã sửa kể từ lúc báo lỗi thì thôi báo đỏ.
  const key = JSON.stringify(reported);
  const atError = useRef({ key, data });
  if (atError.current.key !== key) atError.current = { key, data };
  const errors = Object.fromEntries(Object.entries(reported).filter(([id]) => data[id] === atError.current.data[id]));
  const input = (f: Field) => {
    const common = { label: f.label, required: f.required, error: errors[f.id] };
    const v = data[f.id];
    const text = { ...common, value: (v as string) ?? '' };
    switch (f.type) {
      case 'text':
        return <TextInput {...text} maxLength={500} onChange={(e) => set(f.id, e.target.value)} />;
      case 'longtext':
        return <TextArea {...text} maxLength={10_000} rows={4} onChange={(e) => set(f.id, e.target.value)} />;
      case 'date':
        return <TextInput {...text} type="date" onChange={(e) => set(f.id, e.target.value || null)} />;
      case 'money':
        return <Labeled {...common}>{(a) => <MoneyInput {...a} value={(v as number) ?? null} onChange={(n) => set(f.id, n)} />}</Labeled>;
      case 'number':
        return <Labeled {...common}>{(a) => <NumberInput {...a} value={(v as number) ?? null} onChange={(n) => set(f.id, n)} />}</Labeled>;
      case 'select':
      case 'person': {
        const options = f.type === 'select' ? (f.options ?? []).map((o) => [o, o]) : users.filter((u) => u.status !== 'locked' || u.id === v).map((u) => [u.id, u.name]);
        return (
          <Labeled {...common}>{(a) => (
            <select {...a} className="input" value={(v as string) ?? ''} onChange={(e) => set(f.id, e.target.value || null)}>
              <option value="">Chọn</option>
              {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          )}</Labeled>
        );
      }
      case 'file': {
        const ids = (v as string[]) ?? [];
        return (
          <Labeled {...common} hint="PDF, ảnh, Word, Excel. Mỗi tệp tối đa 20 MB.">{(a) => (
            <FilePicker
              {...a} upload={upload} onBusy={onBusy}
              files={ids.map((id) => files.find((x) => x.id === id) ?? { id, name: 'Tệp', mime: '', size: 0 })}
              onAdd={(file) => { onFile(file); set(f.id, [...((latest.current[f.id] as string[]) ?? []), file.id]); }}
              onRemove={(id) => set(f.id, ids.filter((x) => x !== id))}
            />
          )}</Labeled>
        );
      }
      case 'table':
        return (
          <fieldset>
            <legend className="mb-1 text-sm font-medium">{f.label}{f.required && <span className="text-stamp"> *</span>}</legend>
            <TableInput field={f} value={(v as Row[]) ?? []} onChange={(rows) => set(f.id, rows)} />
            {errors[f.id] && <p className="mt-1 text-sm text-stamp">{errors[f.id]}</p>}
          </fieldset>
        );
    }
  };
  return (
    <div className="space-y-4">
      {def.fields.filter((f) => f.fillAt.includes(nodeId)).map((f) => <div key={f.id} data-field={f.id}>{input(f)}</div>)}
    </div>
  );
}

/** Dữ liệu chỉ đọc của phiếu. */
export function DataView({ def, data, users, files }: { def: Definition; data: Data; users: OrgUser[]; files: FileInfo[] }) {
  const shown = def.fields.filter((f) => !isEmpty(data[f.id]));
  if (!shown.length) return <p className="text-muted">Chưa có thông tin.</p>;
  const view = (f: Field): ReactNode => {
    const v = data[f.id];
    if (f.type === 'file') return <div className="flex flex-wrap gap-2">{(v as string[]).map((id) => { const file = files.find((x) => x.id === id); return file && <FileLink key={id} file={file} />; })}</div>;
    if (f.type === 'table') {
      const cols = f.columns ?? [];
      const right = (c: Column) => (c.type === 'money' || c.type === 'number' ? 'text-right tabular-nums' : 'text-left');
      return (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full">
            <thead><tr className="bg-desk text-sm">{cols.map((c) => <th key={c.id} className={cx('px-3 py-1.5 font-medium', right(c))}>{c.label}</th>)}</tr></thead>
            <tbody>{(v as Row[]).map((r, i) => <tr key={i} className="border-t border-line">{cols.map((c) => <td key={c.id} className={cx('px-3 py-1.5', right(c))}>{displayValue({ ...f, type: c.type } as Field, r[c.id], { users })}</td>)}</tr>)}</tbody>
            {cols.some((c) => c.sum) && <tfoot><tr className="border-t border-line font-semibold"><td colSpan={cols.length} className="px-3 py-1.5 text-right tabular-nums">Cộng: {formatMoney(tableSum(f, v))} đ</td></tr></tfoot>}
          </table>
        </div>
      );
    }
    return <span className={cx('break-words whitespace-pre-wrap', f.type === 'money' && 'text-lg font-semibold tabular-nums')}>{displayValue(f, v, { users })}{f.type === 'money' && ' đ'}</span>;
  };
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {shown.map((f) => (
        <div key={f.id} className={cx(['table', 'file', 'longtext'].includes(f.type) && 'sm:col-span-2')}>
          <dt className="text-sm text-muted">{f.label}</dt><dd>{view(f)}</dd>
        </div>
      ))}
    </dl>
  );
}
