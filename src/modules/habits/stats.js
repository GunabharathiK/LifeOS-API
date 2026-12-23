import { addDays, eachDay, startOfWeek, weekday } from '../../shared/dates.js';

export const isDue = (habit, date) => date >= habit.startDate && (habit.frequency === 'weekly' || !habit.weekdays.length || habit.weekdays.includes(weekday(date)));
export const isDone = (habit, log) => !!log && log.status === 'done' && log.count >= (habit.frequency === 'daily' ? habit.target : 1);

/** done | skipped | missed | open (today, not done yet) | off (not due). A skipped day never counts as done. */
export function dayState(habit, log, date, today) {
  if (isDone(habit, log)) return 'done';
  if (log?.status === 'skipped') return 'skipped';
  if (!isDue(habit, date) || date > today || habit.frequency === 'weekly') return 'off';
  return date === today ? 'open' : 'missed';
}
/** logs: Map of date to log. Today only counts once it is done, so an unfinished today never breaks a streak. */
export function habitStats(habit, logs, today) {
  const done = (d) => isDone(habit, logs.get(d));
  let streak = 0; let best = 0; let run = 0;
  if (habit.frequency === 'weekly') {
    const weekDone = (monday) => [...eachDay(monday, addDays(monday, 6))].filter(done).length;
    const thisWeek = startOfWeek(today);
    for (let w = startOfWeek(habit.startDate); w <= thisWeek; w = addDays(w, 7)) {
      if (weekDone(w) >= habit.target) { run += 1; best = Math.max(best, run); } else if (w !== thisWeek) run = 0;
    }
    streak = run;
    const weeks = (n) => { let hit = 0; let total = 0; for (let i = 0; i < n; i += 1) { const w = addDays(thisWeek, -7 * i); if (addDays(w, 6) < habit.startDate) break; const c = Math.min(weekDone(w), habit.target); hit += c; total += habit.target; } return { done: hit, due: total, percent: total ? Math.round((hit / total) * 100) : 0 }; };
    return { unit: 'week', streak, best, week: weeks(1), month: weeks(4), missed: 0 };
  }
  let missed = 0;
  for (const d of eachDay(habit.startDate, today)) {
    if (!isDue(habit, d)) continue;
    if (done(d)) { run += 1; best = Math.max(best, run); } else if (d !== today) { run = 0; if (logs.get(d)?.status !== 'skipped') missed += 1; }
  }
  streak = run;
  const window = (n) => { const due = [...eachDay(addDays(today, 1 - n), today)].filter((d) => isDue(habit, d) && (d !== today || done(d))); const hit = due.filter(done).length; return { done: hit, due: due.length, percent: due.length ? Math.round((hit / due.length) * 100) : 0 }; };
  return { unit: 'day', streak, best, week: window(7), month: window(30), missed };
}
