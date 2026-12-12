'use client';
import Link from 'next/link';
import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type ComponentProps, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { errorText } from '@/lib/api';
import type { TicketStatus } from '@/lib/types';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

const tones = {
  primary: 'bg-pen text-white hover:bg-pen-dark',
  plain: 'border border-line bg-paper text-ink hover:bg-desk',
  quiet: 'text-pen hover:bg-pen-soft',
  danger: 'border border-stamp/40 bg-paper text-stamp hover:bg-stamp-soft',
} as const;
type Tone = keyof typeof tones;
const buttonClass = (tone: Tone, small?: boolean) =>
  cx(
    'inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors disabled:opacity-50',
    small ? 'min-h-9 px-3 text-sm' : 'min-h-11 px-4',
    tones[tone],
  );

export function Button({ tone = 'plain', small, busy, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; small?: boolean; busy?: boolean }) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy || undefined} className={cx(buttonClass(tone, small), className)}>
      {children}
      {busy && <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden />}
    </button>
  );
}
export const LinkButton = ({ href, tone = 'plain', small, children, className }: { href: string; tone?: Tone; small?: boolean; children: ReactNode; className?: string }) => (
  <Link href={href} className={cx(buttonClass(tone, small), className)}>{children}</Link>
);

/** Nhãn, lỗi và gợi ý cho một ô nhập; ô nhập nhận id qua hàm con. */
export function Labeled({ label, required, error, hint, children }: { label: ReactNode; required?: boolean; error?: string; hint?: ReactNode; children: (p: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId();
  const note = error || hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
        {required && <span className="text-stamp" title="Bắt buộc"> *</span>}
      </label>
      {children({ id, ...(error ? { 'aria-invalid': true } : {}), ...(note ? { 'aria-describedby': `${id}-note` } : {}) })}
      {note && <p id={`${id}-note`} className={cx('mt-1 text-sm', error ? 'text-stamp' : 'text-muted')}>{note}</p>}
    </div>
  );
}
type Extra = { label: ReactNode; error?: string; hint?: ReactNode };
export const TextInput = ({ label, error, hint, ...p }: ComponentProps<'input'> & Extra) => (
  <Labeled {...{ label, error, hint }} required={p.required}>{(a) => <input className="input" {...p} {...a} />}</Labeled>
);
export const TextArea = ({ label, error, hint, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & Extra) => (
  <Labeled {...{ label, error, hint }} required={p.required}>{(a) => <textarea className="input" rows={3} {...p} {...a} />}</Labeled>
);
export const SelectInput = ({ label, error, hint, children, ...p }: SelectHTMLAttributes<HTMLSelectElement> & Extra) => (
  <Labeled {...{ label, error, hint }} required={p.required}>{(a) => <select className="input" {...p} {...a}>{children}</select>}</Labeled>
);
export const Check = ({ label, hint, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: ReactNode }) => (
  <label className={cx('flex min-h-9 items-start gap-2.5 py-1', p.disabled && 'text-muted')}>
    <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-pen" {...p} />
    <span>{label}{hint && <span className="block text-sm text-muted">{hint}</span>}</span>
  </label>
);

export const ErrorNote = ({ error, action }: { error: unknown; action?: ReactNode }) =>
  error ? (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-stamp/30 bg-stamp-soft px-3 py-2 text-stamp">
      <span>{typeof error === 'string' ? error : errorText(error)}</span>{action}
    </div>
  ) : null;

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="sheet px-5 py-10 text-center">
    <p className="font-medium">{title}</p>
    {children && <div className="mx-auto mt-1 max-w-md text-muted">{children}</div>}
  </div>
);
export const Loading = () => (
  <div role="status" className="flex items-center gap-3 py-10 text-muted">
    <span className="size-5 animate-spin rounded-full border-2 border-pen border-r-transparent" aria-hidden /> Đang tải
  </div>
);
export const PageHead = ({ title, children, sub }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0"><h1>{title}</h1>{sub && <div className="mt-1 text-muted">{sub}</div>}</div>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </div>
);

export const statusText: Record<TicketStatus, string> = {
  draft: 'Nháp', running: 'Đang chạy', needs_info: 'Chờ bổ sung', completed: 'Hoàn thành', rejected: 'Từ chối', cancelled: 'Đã hủy',
};
const statusTone: Record<TicketStatus, string> = {
  draft: 'bg-desk text-muted', running: 'bg-pen-soft text-pen-dark', needs_info: 'bg-wait-soft text-wait',
  completed: 'bg-done-soft text-done', rejected: 'bg-stamp-soft text-stamp', cancelled: 'bg-desk text-muted',
};
export const Tag = ({ className, children }: { className?: string; children: ReactNode }) => (
  <span className={cx('inline-block rounded px-2 py-0.5 text-sm font-medium whitespace-nowrap', className)}>{children}</span>
);
export const StatusTag = ({ status }: { status: TicketStatus }) => <Tag className={statusTone[status]}>{statusText[status]}</Tag>;

export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cx('m-auto max-h-[92dvh] w-[calc(100vw-1.5rem)] rounded-xl bg-paper p-0 text-ink shadow-2xl', wide ? 'max-w-2xl' : 'max-w-lg')}
    >
      {open && (
        <div className="p-5">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 id={titleId}>{title}</h2>
            <button type="button" onClick={onClose} aria-label="Đóng" className="-m-2 grid size-10 place-items-center rounded-md text-xl text-muted hover:bg-desk">×</button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

const ToastContext = createContext<(text: string, tone?: 'ok' | 'bad') => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<{ id: number; text: string; tone: 'ok' | 'bad' }[]>([]);
  const next = useRef(0);
  const show = useCallback((text: string, tone: 'ok' | 'bad' = 'ok') => {
    const id = ++next.current;
    setList((l) => [...l.slice(-2), { id, text, tone }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), tone === 'bad' ? 7000 : 3500);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div aria-live="polite" className="no-print pointer-events-none fixed inset-x-3 bottom-24 z-50 flex flex-col items-center gap-2 sm:bottom-6">
        {list.map((t) => (
          <div key={t.id} className={cx('max-w-md rounded-md px-4 py-2.5 font-medium text-white shadow-lg', t.tone === 'bad' ? 'bg-stamp' : 'bg-ink')}>{t.text}</div>
        ))}
      </div>
    </ToastContext>
  );
}

/** Ô chép đường dẫn để người dùng tự gửi qua Zalo. */
export function CopyLink({ url }: { url: string }) {
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="flex gap-2">
      <input ref={ref} readOnly value={url} aria-label="Đường dẫn" className="input" onFocus={(e) => e.target.select()} />
      <Button
        tone="primary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            toast('Đã chép đường dẫn');
          } catch {
            ref.current?.select();
            toast('Trình duyệt chặn chép tự động. Hãy nhấn giữ để chép.', 'bad');
          }
        }}
      >
        Chép
      </Button>
    </div>
  );
}
