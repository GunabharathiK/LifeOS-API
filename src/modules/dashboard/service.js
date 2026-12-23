import { addDays, timeKey, todayKey } from '../../shared/dates.js';
import { listOverdue, listRange } from '../tasks/index.js';

const minutesOf = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
/** What to do now: something in progress, else nothing until the next start. Items with no end count as an hour long. */
export function pickNowAndNext(today, time) {
  const open = today.filter((t) => t.status === 'pending' && t.startTime);
  const running = open.filter((t) => t.startTime <= time && (t.endTime ? t.endTime > time : minutesOf(time) - minutesOf(t.startTime) < 60));
  return { now: running.at(-1) ?? null, next: open.find((t) => t.startTime > time) ?? null };
}
/** Today from the task engine, plus a part from every module that offers one. */
export async function overview(user, modules) {
  const today = todayKey(user.timezone);
  const week = await listRange(user, { from: today, to: addDays(today, 7) });
  const todays = week.filter((t) => t.scheduledDate === today);
  const tasks = todays.filter((t) => t.kind === 'task');
  const completed = tasks.filter((t) => t.status === 'completed').length;
  const { now, next } = pickNowAndNext(todays, timeKey(user.timezone));
  const contributors = modules.filter((m) => m.dashboard);
  const parts = await Promise.all(contributors.map((m) => m.dashboard(user, { today, tomorrow: addDays(today, 1) })));
  return {
    today, tasks: todays, now, next: next ?? week.find((t) => t.scheduledDate > today && t.status === 'pending' && t.startTime) ?? null,
    progress: { total: tasks.length, completed, percent: tasks.length ? Math.round((completed / tasks.length) * 100) : 0 },
    overdue: (await listOverdue(user)).filter((t) => t.scheduledDate < today),
    tomorrow: week.filter((t) => t.scheduledDate === addDays(today, 1)),
    ...Object.fromEntries(contributors.map((m, i) => [m.name, parts[i]])),
  };
}
