import type { Duration } from './types';

export interface Calendar {
  /** 1 = thứ Hai … 7 = Chủ nhật. */
  days: number[];
  start: string;
  end: string;
  breakStart: string | null;
  breakEnd: string | null;
  /** YYYY-MM-DD theo giờ Việt Nam. */
  holidays: string[];
}

export const defaultCalendar: Calendar = {
  days: [1, 2, 3, 4, 5],
  start: '08:00',
  end: '17:00',
  breakStart: '12:00',
  breakEnd: '13:00',
  holidays: [],
};

// Việt Nam cố định UTC+7, không đổi giờ theo mùa.
const OFFSET = 7 * 60;
const MIN = 60_000;
const DAY = 24 * 60;
const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

const shifts = (cal: Calendar): [number, number][] =>
  cal.breakStart && cal.breakEnd
    ? [[minutes(cal.start), minutes(cal.breakStart)], [minutes(cal.breakEnd), minutes(cal.end)]]
    : [[minutes(cal.start), minutes(cal.end)]];

const dayLength = (cal: Calendar) => shifts(cal).reduce((n, [a, b]) => n + (b - a), 0);
const toMinutes = (cal: Calendar, d: Duration) => d.amount * (d.unit === 'day' ? dayLength(cal) : 60);

function addMinutes(cal: Calendar, from: Date, amount: number): Date {
  let left = amount;
  const local = Math.ceil(from.getTime() / MIN) + OFFSET;
  let day = Math.floor(local / DAY);
  let cursor = local - day * DAY;
  // Giới hạn 10 năm để lịch cấu hình sai không làm treo hệ thống.
  for (let i = 0; i < 3660; i++, day++, cursor = 0) {
    const date = new Date(day * DAY * MIN);
    const weekday = date.getUTCDay() || 7;
    if (!cal.days.includes(weekday) || cal.holidays.includes(date.toISOString().slice(0, 10))) continue;
    for (const [a, b] of shifts(cal)) {
      const begin = Math.max(a, cursor);
      if (begin >= b) continue;
      if (left <= b - begin) return new Date((day * DAY + begin + left - OFFSET) * MIN);
      left -= b - begin;
    }
  }
  throw new Error('Lịch làm việc không có ngày làm việc nào');
}

export const addWorkingTime = (cal: Calendar, from: Date, d: Duration) => addMinutes(cal, from, toMinutes(cal, d));

export const isWorkingDay = (cal: Calendar, date: string) => cal.days.includes(new Date(`${date}T00:00:00Z`).getUTCDay() || 7) && !cal.holidays.includes(date);

/** Ngày (YYYY-MM-DD) theo giờ Việt Nam và thời điểm của một giờ trong ngày đó. */
export const vnDate = (at: Date) => new Date(at.getTime() + OFFSET * MIN).toISOString().slice(0, 10);
export const vnTime = (date: string, time = '00:00') => new Date(`${date}T${time}:00+07:00`);
export const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY * MIN).toISOString().slice(0, 10);

/** Số phút làm việc giữa hai thời điểm. */
export function workingMinutes(cal: Calendar, from: Date, to: Date): number {
  const [a, b] = [from, to].map((d) => d.getTime() / MIN + OFFSET) as [number, number];
  let total = 0;
  for (let day = Math.floor(a / DAY); day * DAY < b; day++) {
    if (!isWorkingDay(cal, new Date(day * DAY * MIN).toISOString().slice(0, 10))) continue;
    for (const [s, e] of shifts(cal)) total += Math.max(0, Math.min(b, day * DAY + e) - Math.max(a, day * DAY + s));
  }
  return Math.round(total);
}

/** Như workingMinutes nhưng tính sẵn tổng theo ngày, để thống kê hàng chục nghìn việc không làm đứng máy chủ. */
export function workingClock(cal: Calendar, from: Date, to: Date): (a: Date, b: Date) => number {
  const first = Math.floor((from.getTime() / MIN + OFFSET) / DAY);
  const last = Math.floor((to.getTime() / MIN + OFFSET) / DAY) + 1;
  const works: boolean[] = [];
  const before = [0];
  for (let day = first; day <= last; day++) {
    works.push(isWorkingDay(cal, new Date(day * DAY * MIN).toISOString().slice(0, 10)));
    before.push(before.at(-1)! + (works.at(-1) ? dayLength(cal) : 0));
  }
  const hours = shifts(cal);
  const passed = (at: Date) => {
    const local = at.getTime() / MIN + OFFSET;
    const i = Math.min(Math.max(Math.floor(local / DAY) - first, 0), works.length - 1);
    if (!works[i]) return before[i]!;
    const minute = local - (first + i) * DAY;
    return before[i]! + hours.reduce((n, [s, e]) => n + Math.max(0, Math.min(minute, e) - s), 0);
  };
  return (a, b) => Math.max(0, Math.round(passed(b) - passed(a)));
}

/** Mốc nhắc khi còn 25% thời hạn, mốc hết hạn, mốc báo người phụ trách (quá hạn thêm 1 ngày làm việc). */
export function reminderTimes(cal: Calendar, openedAt: Date, due: Duration) {
  const total = toMinutes(cal, due);
  const dueAt = addMinutes(cal, openedAt, total);
  return {
    remindAt: addMinutes(cal, openedAt, Math.floor(total * 0.75)),
    dueAt,
    escalateAt: addMinutes(cal, dueAt, dayLength(cal)),
  };
}
