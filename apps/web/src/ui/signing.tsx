'use client';
import { formatDate, vnDate } from '@ew/engine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, errorText } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Delegation } from '@/lib/types';
import { Button, ErrorNote, SelectInput, TextInput, useToast } from './kit';

export function SignatureSection() {
  const client = useQueryClient();
  const toast = useToast();
  const [drawing, setDrawing] = useState(false);
  const q = useQuery({ queryKey: ['signature'], queryFn: () => api<{ id: string | null }>('workflow', '/me/signature') });
  const done = (text: string) => { setDrawing(false); client.invalidateQueries({ queryKey: ['signature'] }); toast(text); };
  const save = useMutation({ mutationFn: (image: Blob) => api('workflow', '/me/signature', { method: 'PUT', body: image }), onSuccess: () => done('Đã lưu chữ ký') });
  const remove = useMutation({ mutationFn: () => api('workflow', '/me/signature', { method: 'DELETE' }), onSuccess: () => done('Đã xóa chữ ký') });
  return (
    <section className="sheet space-y-4 p-5" aria-label="Chữ ký">
      <div><h2>Ảnh chữ ký</h2><p className="text-muted">Hiện trên bản in khi bạn gửi hoặc duyệt phiếu. Đây là ảnh, không phải chữ ký số có giá trị pháp lý.</p></div>
      <ErrorNote error={q.error ?? save.error ?? remove.error} />
      {q.data?.id && !drawing && <img src={`/api/workflow/me/signature/image?v=${q.data.id}`} alt="Chữ ký hiện tại của bạn" className="h-28 max-w-full rounded-md border border-line object-contain p-2" />}
      {drawing ? <SignaturePad busy={save.isPending} onCancel={() => setDrawing(false)} onSave={(b) => save.mutate(b)} /> : (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setDrawing(true)}>{q.data?.id ? 'Vẽ chữ ký mới' : 'Vẽ chữ ký'}</Button>
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-line px-4 font-medium focus-within:outline-2 focus-within:outline-pen hover:bg-desk">
            <input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) save.mutate(f); e.target.value = ''; }} />Tải ảnh lên
          </label>
          {q.data?.id && <Button tone="danger" busy={remove.isPending} onClick={() => remove.mutate()}>Xóa</Button>}
        </div>
      )}
      <p className="text-sm text-muted">Phiếu đã ký giữ nguyên ảnh tại thời điểm ký, kể cả khi bạn đổi hoặc xóa chữ ký.</p>
    </section>
  );
}

function SignaturePad({ onSave, onCancel, busy }: { onSave: (image: Blob) => void; onCancel: () => void; busy: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [empty, setEmpty] = useState(true);
  const last = useRef<{ x: number; y: number } | null>(null);
  const bounds = useRef({ left: Infinity, top: Infinity, right: 0, bottom: 0 });
  const reset = () => {
    const c = ref.current!;
    const scale = 2;
    c.width = c.clientWidth * scale;
    c.height = c.clientHeight * scale;
    const g = c.getContext('2d')!;
    g.scale(scale, scale);
    Object.assign(g, { lineWidth: 2.6, lineCap: 'round', lineJoin: 'round', strokeStyle: '#1f2f7a' });
    bounds.current = { left: Infinity, top: Infinity, right: 0, bottom: 0 };
    setEmpty(true);
  };
  /** Cắt sát nét vẽ để chữ ký không bị nhỏ xíu giữa khoảng trắng trên bản in. */
  const save = () => {
    const from = ref.current!;
    const scale = from.width / from.clientWidth;
    const b = bounds.current;
    const x = Math.max(0, (b.left - 6) * scale);
    const y = Math.max(0, (b.top - 6) * scale);
    const to = document.createElement('canvas');
    to.width = Math.max(1, Math.min(from.width, (b.right + 6) * scale) - x);
    to.height = Math.max(1, Math.min(from.height, (b.bottom + 6) * scale) - y);
    to.getContext('2d')!.drawImage(from, -x, -y);
    to.toBlob((image) => image && onSave(image), 'image/png');
  };
  useEffect(reset, []);
  const at = (e: React.PointerEvent) => ({ x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY });
  return (
    <div className="space-y-3">
      <canvas
        ref={ref} aria-label="Ô vẽ chữ ký" className="h-44 w-full touch-none rounded-md border-2 border-dashed border-pen/40 bg-paper"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); last.current = at(e); }}
        onPointerMove={(e) => {
          if (!last.current) return;
          const g = e.currentTarget.getContext('2d')!;
          const p = at(e);
          g.beginPath();
          g.moveTo(last.current.x, last.current.y);
          g.lineTo(p.x, p.y);
          g.stroke();
          const b = bounds.current;
          for (const q of [last.current, p]) Object.assign(b, { left: Math.min(b.left, q.x), top: Math.min(b.top, q.y), right: Math.max(b.right, q.x), bottom: Math.max(b.bottom, q.y) });
          last.current = p;
          setEmpty(false);
        }}
        onPointerUp={() => (last.current = null)} onPointerCancel={() => (last.current = null)}
      />
      <div className="flex flex-wrap gap-2"><Button tone="primary" disabled={empty} busy={busy} onClick={save}>Lưu chữ ký</Button><Button disabled={empty} onClick={reset}>Vẽ lại</Button><Button tone="quiet" onClick={onCancel}>Đóng</Button></div>
    </div>
  );
}

export function DelegationSection() {
  const { me, org, name } = useSession();
  const client = useQueryClient();
  const toast = useToast();
  const today = vnDate(new Date());
  const [form, setForm] = useState({ userId: me.id, delegateId: '', startsOn: today, endsOn: today });
  const q = useQuery({ queryKey: ['delegations'], queryFn: () => api<Delegation[]>('workflow', '/delegations') });
  const refresh = () => { client.invalidateQueries({ queryKey: ['delegations'] }); client.invalidateQueries({ queryKey: ['home'] }); };
  const add = useMutation({ mutationFn: () => api('workflow', '/delegations', { method: 'POST', body: form }), onSuccess: () => { toast('Đã ủy quyền'); setForm({ ...form, delegateId: '' }); refresh(); } });
  const cancel = useMutation({ mutationFn: (id: string) => api('workflow', `/delegations/${id}/cancel`, { method: 'POST', body: {} }), onSuccess: () => { toast('Đã hủy ủy quyền'); refresh(); }, onError: (e) => toast(errorText(e), 'bad') });
  const people = org.users.filter((u) => u.status === 'active');
  return (
    <section className="sheet space-y-4 p-5" aria-label="Ủy quyền khi vắng">
      <div><h2>Ủy quyền khi vắng</h2><p className="text-muted">Người nhận thấy và xử lý thay được mọi việc đang chờ bạn trong thời gian này. Bạn vẫn tự xử lý được, và lịch sử ghi rõ ai làm thay ai.</p></div>
      {!!q.data?.length && (
        <ul className="divide-y divide-line rounded-md border border-line">
          {q.data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span>{name(d.userId)} ủy quyền cho <span className="font-medium">{d.delegateId === me.id ? 'bạn' : name(d.delegateId)}</span>, {d.startsOn === d.endsOn ? formatDate(d.startsOn) : `${formatDate(d.startsOn)} đến ${formatDate(d.endsOn)}`}</span>
              {(d.userId === me.id || me.role === 'admin') && <Button small tone="quiet" className="text-stamp" onClick={() => cancel.mutate(d.id)}>Hủy</Button>}
            </li>
          ))}
        </ul>
      )}
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <ErrorNote error={q.error ?? add.error} />
        {me.role === 'admin' && <SelectInput label="Người vắng" value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })}>{people.map((u) => <option key={u.id} value={u.id}>{u.id === me.id ? `${u.name} (tôi)` : u.name}</option>)}</SelectInput>}
        <SelectInput label="Người xử lý thay" required value={form.delegateId} onChange={(e) => setForm({ ...form, delegateId: e.target.value })}><option value="">Chọn người</option>{people.filter((u) => u.id !== form.userId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</SelectInput>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput type="date" label="Từ ngày" required min={today} value={form.startsOn} onChange={(e) => setForm({ ...form, startsOn: e.target.value, endsOn: form.endsOn < e.target.value ? e.target.value : form.endsOn })} />
          <TextInput type="date" label="Đến hết ngày" required min={form.startsOn} value={form.endsOn} onChange={(e) => setForm({ ...form, endsOn: e.target.value })} />
        </div>
        <Button type="submit" tone="primary" disabled={!form.delegateId} busy={add.isPending}>Ủy quyền</Button>
      </form>
    </section>
  );
}
