import { daysInMonth, diffDays, eachDay, monthOf, monthsBetween, startOfWeek, weekday } from '../../shared/dates.js';

export const isRecurring = (task) => (task.recurrence?.freq ?? 'none') !== 'none';

/** Does this task's own schedule fall on `date`? Ignores per-date exceptions. */
export function occursOn(task, date) {
  const { freq = 'none', interval = 1, weekdays = [], dates = [], until = null } = task.recurrence ?? {};
  if (freq === 'none') return date === task.date;
  if (freq === 'dates') return dates.includes(date) && (!until || date <= until);
  if (date < task.date || (until && date > until)) return false;
  if (freq === 'daily') return diffDays(date, task.date) % interval === 0;
  if (freq === 'weekly') {
    const days = weekdays.length ? weekdays : [weekday(task.date)];
    return days.includes(weekday(date)) && (diffDays(startOfWeek(date), startOfWeek(task.date)) / 7) % interval === 0;
  }
  if (freq === 'monthly') {
    // The 29th to 31st fall back to the last day of shorter months.
    const day = Math.min(Number(task.date.slice(8)), daysInMonth(date));
    return Number(date.slice(8)) === day && monthsBetween(monthOf(date), monthOf(task.date)) % interval === 0;
  }
  return false;
}

export function expand(task, from, to) {
  if (!isRecurring(task)) return task.date >= from && task.date <= to ? [task.date] : [];
  const out = [];
  for (const d of eachDay(from, to)) if (occursOn(task, d)) out.push(d);
  return out;
}
