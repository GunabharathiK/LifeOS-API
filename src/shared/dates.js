import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/** Date keys are 'YYYY-MM-DD' calendar days, with no timezone. Arithmetic is done in UTC to avoid DST shifts. */
const DAY = 86_400_000;
const toUtc = (key) => new Date(`${key}T00:00:00Z`);
const toKey = (d) => d.toISOString().slice(0, 10);

export const isDateKey = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toUtc(s).getTime()) && toKey(toUtc(s)) === s;
export const isTimeKey = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const isTimezone = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };

export const todayKey = (tz, now = new Date()) => formatInTimeZone(now, tz, 'yyyy-MM-dd');
export const timeKey = (tz, now = new Date()) => formatInTimeZone(now, tz, 'HH:mm');
export const addDays = (key, n) => toKey(new Date(toUtc(key).getTime() + n * DAY));
export const diffDays = (a, b) => Math.round((toUtc(a) - toUtc(b)) / DAY);
export const weekday = (key) => toUtc(key).getUTCDay();
export const startOfWeek = (key) => addDays(key, -((weekday(key) + 6) % 7));
export const daysInMonth = (key) => { const d = toUtc(key); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); };
export const monthOf = (key) => key.slice(0, 7);
export const monthRange = (month) => ({ from: `${month}-01`, to: `${month}-${String(daysInMonth(`${month}-01`)).padStart(2, '0')}` });
export const addMonths = (month, n) => {
  const [y, m] = month.split('-').map(Number);
  return toKey(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7);
};
export const monthsBetween = (a, b) => {
  const [y1, m1] = a.split('-').map(Number);
  const [y2, m2] = b.split('-').map(Number);
  return (y1 - y2) * 12 + (m1 - m2);
};
export function* eachDay(from, to) { for (let d = from; d <= to; d = addDays(d, 1)) yield d; }
/** The UTC instant of a wall-clock time in a timezone. */
export const instantOf = (date, time, tz) => fromZonedTime(`${date}T${time}:00`, tz);
