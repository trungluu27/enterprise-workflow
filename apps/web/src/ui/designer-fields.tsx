'use client';
import { nodeName, START, type Column, type ColumnType, type Definition, type Field, type FieldType, type Issue } from '@ew/engine';
import { useEffect, useRef, useState } from 'react';
import { conditionFields, isStep, newId, patchField, renameField, toggleFill } from '@/lib/edit';
import type { Commit } from './designer';
import { Button, Check, cx, SelectInput, TextInput } from './kit';

const typeNames: Record<FieldType, string> = {
  text: 'Chữ ngắn', longtext: 'Chữ dài', number: 'Số', money: 'Tiền (VNĐ)', date: 'Ngày', select: 'Chọn một', person: 'Người', file: 'Tệp', table: 'Bảng',
};
const columnTypes: Record<ColumnType, string> = { text: 'Chữ', number: 'Số', money: 'Tiền', date: 'Ngày' };

export function FieldsTab({ def, commit, issues }: { def: Definition; commit: Commit; issues: Issue[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const title = useRef<HTMLInputElement>(null);
  const used = conditionFields(def);
  const steps = def.nodes.filter(isStep);
  const add = () => {
    const id = newId();
    let n = def.fields.length + 1;
    while (def.fields.some((f) => f.label === `Trường ${n}`)) n++;
    commit((d) => ({ ...d, fields: [...d.fields, { id, label: `Trường ${n}`, type: 'text', required: false, important: false, fillAt: [START] }] }));
    setOpen(id);
  };
  const move = (i: number, by: number) => commit((d) => {
    const fields = [...d.fields];
    const [f] = fields.splice(i, 1);
    fields.splice(i + by, 0, f!);
    return { ...d, fields };
  });
  const titleIssue = issues.find((i) => i.code.startsWith('TITLE') || i.code === 'NO_TITLE');
  const insertToken = (label: string) => {
    const at = title.current?.selectionStart ?? def.titleTemplate.length;
    commit((d) => ({ ...d, titleTemplate: `${d.titleTemplate.slice(0, at)}{${label}}${d.titleTemplate.slice(at)}` }));
  };
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <section className="sheet space-y-3 p-4 sm:p-5">
        <TextInput ref={title} label="Tiêu đề của mỗi phiếu" value={def.titleTemplate} maxLength={300} error={titleIssue?.message} onChange={(e) => commit((d) => ({ ...d, titleTemplate: e.target.value }), 'title')} hint="Phần trong dấu { } được thay bằng nội dung của phiếu." />
        <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-muted">Chèn:</span>{def.fields.filter((f) => f.type !== 'file' && f.label.trim()).map((f) => <button key={f.id} type="button" onClick={() => insertToken(f.label)} className="rounded border border-line px-2 py-1 text-sm hover:bg-pen-soft">{f.label}</button>)}</div>
      </section>
      <ul className="sheet divide-y divide-line">
        {def.fields.map((f, i) => {
          const mine = issues.filter((x) => x.fieldId === f.id);
          const places = f.fillAt.flatMap((id) => (id === START ? ['lúc tạo phiếu'] : steps.filter((s) => s.id === id).map((s) => `bước ${nodeName(s)}`)));
          return (
            <li key={f.id}>
              <div className="flex items-center gap-1 pr-2">
                <button type="button" aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)} className="min-w-0 flex-1 px-4 py-3 text-left hover:bg-desk/50">
                  <span className="block font-medium break-words">{f.label || 'Chưa đặt tên'}{f.required && <span className="text-stamp"> *</span>}</span>
                  <span className={cx('block text-sm', mine.length ? 'text-stamp' : 'text-muted')}>{mine[0]?.message ?? `${typeNames[f.type]}, điền ${places.join(' và ')}${f.important ? ', quan trọng' : ''}`}</span>
                </button>
                <button type="button" aria-label={`Đưa ${f.label} lên`} disabled={i === 0} onClick={() => move(i, -1)} className="grid size-9 place-items-center rounded-md hover:bg-desk disabled:opacity-25">↑</button>
                <button type="button" aria-label={`Đưa ${f.label} xuống`} disabled={i === def.fields.length - 1} onClick={() => move(i, 1)} className="grid size-9 place-items-center rounded-md hover:bg-desk disabled:opacity-25">↓</button>
              </div>
              {open === f.id && <FieldEditor f={f} def={def} commit={commit} locked={used.has(f.id)} onRemove={() => { commit((d) => ({ ...d, fields: d.fields.filter((x) => x.id !== f.id) })); setOpen(null); }} />}
            </li>
          );
        })}
      </ul>
      <Button tone="primary" onClick={add}>Thêm trường</Button>
    </div>
  );
}

/** Tên trường chỉ ghi vào bản nháp khi gõ xong, vì tiêu đề phiếu đổi theo tên và tên gõ dở có thể trống hoặc trùng. */
function LabelInput({ f, def, commit }: { f: Field; def: Definition; commit: Commit }) {
  const [text, setText] = useState(f.label);
  useEffect(() => setText(f.label), [f.label]);
  const clean = text.replace(/[{}]/g, '').trim();
  const taken = def.fields.some((x) => x.id !== f.id && x.label.trim().toLowerCase() === clean.toLowerCase());
  const save = () => {
    if (!clean || taken) setText(f.label);
    else if (clean !== f.label) commit((d) => renameField(d, f.id, clean));
  };
  return <TextInput label="Tên trường" value={text} maxLength={200} error={!clean ? 'Hãy nhập tên trường.' : taken ? 'Đã có trường tên này.' : undefined} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />;
}

function FieldEditor({ f, def, commit, locked, onRemove }: { f: Field; def: Definition; commit: Commit; locked: boolean; onRemove: () => void }) {
  const set = (patch: Partial<Field>, merge?: string) => commit((d) => patchField(d, f.id, patch), merge);
  const setType = (type: FieldType) => {
    const money = type === 'money';
    set({
      type,
      options: type === 'select' ? (f.options ?? ['Lựa chọn 1', 'Lựa chọn 2']) : undefined,
      columns: type === 'table' ? (f.columns ?? [{ id: newId(), label: 'Nội dung', type: 'text' }, { id: newId(), label: 'Thành tiền', type: 'money', sum: true }]) : undefined,
      ...(money || type === 'table' ? { important: true, fillAt: f.fillAt.slice(0, 1) } : {}),
    });
  };
  const cols = f.columns ?? [];
  const setCol = (id: string, patch: Partial<Column>, merge?: string) => set({ columns: cols.map((c) => (c.id === id ? { ...c, ...patch } : c)) }, merge);
  return (
    <div className="space-y-4 border-t border-line bg-desk/30 px-4 py-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <LabelInput f={f} def={def} commit={commit} />
        <SelectInput label="Loại" value={f.type} disabled={locked} hint={locked ? 'Đang dùng trong điều kiện nên không đổi được loại.' : undefined} onChange={(e) => setType(e.target.value as FieldType)}>{Object.entries(typeNames).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectInput>
      </div>
      {f.type === 'select' && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Các lựa chọn</legend>
          {(f.options ?? []).map((o, i) => (
            <div key={i} className="flex gap-2"><input aria-label={`Lựa chọn ${i + 1}`} className="input" value={o} maxLength={200} onChange={(e) => set({ options: f.options!.map((x, j) => (j === i ? e.target.value : x)) }, `option:${f.id}:${i}`)} /><button type="button" aria-label={`Xóa lựa chọn ${o}`} className="w-10 rounded-md text-lg text-muted hover:bg-desk" onClick={() => set({ options: f.options!.filter((_, j) => j !== i) })}>×</button></div>
          ))}
          <Button small onClick={() => set({ options: [...(f.options ?? []), ''] })}>Thêm lựa chọn</Button>
        </fieldset>
      )}
      {f.type === 'table' && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Các cột</legend>
          {cols.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-2">
              <input aria-label="Tên cột" className="input min-w-36 flex-1" value={c.label} maxLength={200} onChange={(e) => setCol(c.id, { label: e.target.value }, `col:${c.id}`)} />
              <select aria-label={`Loại cột ${c.label}`} className="input w-24" value={c.type} onChange={(e) => setCol(c.id, { type: e.target.value as ColumnType, sum: undefined })}>{Object.entries(columnTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              {c.type === 'money' && <Check label="Cộng cột này" checked={!!c.sum} onChange={(e) => set({ columns: cols.map((x) => ({ ...x, sum: x.id === c.id && e.target.checked ? true : undefined })) })} />}
              <button type="button" aria-label={`Xóa cột ${c.label}`} disabled={cols.length === 1} className="size-10 rounded-md text-lg text-muted hover:bg-desk disabled:opacity-30" onClick={() => set({ columns: cols.filter((x) => x.id !== c.id) })}>×</button>
            </div>
          ))}
          {cols.length < 20 && <Button small onClick={() => set({ columns: [...cols, { id: newId(), label: `Cột ${cols.length + 1}`, type: 'text' }] })}>Thêm cột</Button>}
        </fieldset>
      )}
      <div className="grid gap-x-6 sm:grid-cols-2">
        <Check label="Bắt buộc điền" checked={f.required} disabled={locked} onChange={(e) => set({ required: e.target.checked })} />
        <Check label="Quan trọng" hint="Đổi giá trị thì các bước đã duyệt phải làm lại." checked={f.important} disabled={locked} onChange={(e) => set({ important: e.target.checked, ...(e.target.checked ? { fillAt: f.fillAt.slice(0, 1) } : {}) })} />
      </div>
      {locked && <p className="text-sm text-muted">Trường này đang dùng trong điều kiện nên luôn bắt buộc và quan trọng.</p>}
      <fieldset>
        <legend className="text-sm font-medium">Điền ở đâu</legend>
        <div className="grid gap-x-6 sm:grid-cols-2">
          <Check label="Lúc tạo phiếu" checked={f.fillAt.includes(START)} onChange={() => commit((d) => toggleFill(d, f.id, START))} />
          {def.nodes.filter(isStep).map((s) => <Check key={s.id} label={`Bước ${nodeName(s)}`} checked={f.fillAt.includes(s.id)} onChange={() => commit((d) => toggleFill(d, f.id, s.id))} />)}
        </div>
        {f.important && <p className="text-sm text-muted">Trường quan trọng chỉ điền ở một nơi, chọn nơi mới sẽ bỏ nơi cũ.</p>}
      </fieldset>
      <Button small tone="danger" disabled={locked} onClick={onRemove}>Xóa trường</Button>
    </div>
  );
}
