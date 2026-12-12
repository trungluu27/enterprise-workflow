const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', ...o });
const dateTime = fmt({ day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const shortDay = fmt({ day: '2-digit', month: '2-digit' });
const clock = fmt({ hour: '2-digit', minute: '2-digit' });

export const fullTime = (iso: string) => dateTime.format(new Date(iso));
export const shortTime = (iso: string) => `${clock.format(new Date(iso))} ${shortDay.format(new Date(iso)).replace('-', '/')}`;

export function span(ms: number) {
  const m = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  if (m < 60) return `${m} phút`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} giờ` : `${Math.round(h / 24)} ngày`;
}
export const ago = (iso: string) => `${span(Date.now() - new Date(iso).getTime())} trước`;
export const waited = (iso: string) => span(Date.now() - new Date(iso).getTime());
export const dueText = (iso: string) => {
  const d = new Date(iso).getTime() - Date.now();
  return d < 0 ? `Quá hạn ${span(d)}` : `Còn ${span(d)}`;
};
