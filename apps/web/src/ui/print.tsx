'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { fullTime } from '@/lib/time';
import type { TicketDetail } from '@/lib/types';
import { DataView } from './form';
import { Button, ErrorNote, LinkButton, Loading, statusText } from './kit';

/** Bản in một phiếu; người dùng chọn "Lưu dưới dạng PDF" trong hộp thoại in. */
export function PrintPage({ id }: { id: string }) {
  const { me, org } = useSession();
  const q = useQuery({ queryKey: ['ticket', id], queryFn: () => api<TicketDetail>('workflow', `/tickets/${id}`) });
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <Loading />;
  const t = q.data;
  const person = (userId: string | null) => org.users.find((u) => u.id === userId)?.name ?? '';
  const signed = t.history.filter((h) => ['submitted', 'resubmitted', 'acted', 'returned', 'rejected'].includes(h.type));
  return (
    <div className="mx-auto max-w-3xl">
      <div className="no-print mb-4 flex justify-between gap-2"><LinkButton href={`/phieu/${id}`}>Về phiếu</LinkButton><Button tone="primary" onClick={() => window.print()}>In hoặc lưu PDF</Button></div>
      <article className="sheet p-8 print:border-0 print:p-0">
        <p className="font-semibold">{me.company}</p>
        <h1 className="mt-6 text-center">{t.title}</h1>
        <p className="mb-6 text-center text-muted">{t.templateName}, số {t.code}, {statusText[t.status].toLowerCase()}</p>
        <DataView def={t.definition} data={t.data} users={org.users} files={t.files} />
        <div className="sign-strip mt-8">
          {signed.map((h) => (
            <div key={h.id} className="sign-box break-inside-avoid">
              <span className="font-medium">{h.nodeName ?? 'Người lập phiếu'}</span><span className="text-sm text-muted">{fullTime(h.at)}</span>
              {h.signatureId && <img src={`/api/workflow/tickets/${id}/signatures/${h.signatureId}`} alt={`Chữ ký của ${person(h.userId)}`} className="sign-image" />}
              <span className="sign-mark">{h.button ?? (h.type === 'submitted' ? 'Gửi phiếu' : 'Gửi lại')}</span><span>{person(h.userId)}{typeof h.details?.onBehalfOf === 'string' && ` (thay ${person(h.details.onBehalfOf)})`}</span>{h.reason && <span className="text-sm">{h.reason}</span>}
            </div>
          ))}
        </div>
        <p className="mt-6 text-sm text-muted">In lúc {fullTime(new Date().toISOString())} bởi {me.name}</p>
      </article>
    </div>
  );
}
