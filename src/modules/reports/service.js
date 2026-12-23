import { eachDay, monthOf, startOfWeek, todayKey } from '../../shared/dates.js';
import * as career from '../career/index.js';
import * as food from '../food/index.js';
import * as habits from '../habits/index.js';
import { listRange, settledHistory } from '../tasks/index.js';

const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
const group = (days, keyOf) => {
  const out = new Map();
  for (const d of days) { const k = keyOf(d.date); const g = out.get(k) ?? { key: k, total: 0, completed: 0 }; g.total += d.total; g.completed += d.completed; out.set(k, g); }
  return [...out.values()].map((g) => ({ ...g, percent: percent(g.completed, g.total) }));
};
/** Task results up to today. Skipped tasks are counted on their own and don't lower the completion rate. */
export async function taskReport(user, from, to) {
  const today = todayKey(user.timezone);
  const end = to < today ? to : today;
  const days = new Map([...eachDay(from, end)].map((date) => [date, { date, total: 0, completed: 0, skipped: 0 }]));
  const current = end >= from ? await listRange(user, { from, to: end }) : [];
  const seen = new Set(current.map((t) => `${t.taskId}:${t.date}`));
  // Finished tasks whose task was deleted later still count.
  const gone = (await settledHistory(user.id, from, end)).filter((o) => !seen.has(`${o.taskId}:${o.date}`)).map((o) => ({ ...o.snapshot, status: o.status, scheduledDate: o.movedTo ?? o.date }));
  const categories = new Map();
  for (const t of [...current, ...gone]) {
    const day = days.get(t.scheduledDate);
    if (!day || (t.kind ?? 'task') !== 'task') continue;
    if (t.status === 'skipped') { day.skipped++; continue; }
    const c = categories.get(t.category) ?? { name: t.category, total: 0, completed: 0 };
    day.total++; c.total++;
    if (t.status === 'completed') { day.completed++; c.completed++; }
    categories.set(t.category, c);
  }
  const daily = [...days.values()].map((d) => ({ ...d, percent: percent(d.completed, d.total) }));
  const sum = (f) => daily.reduce((s, d) => s + d[f], 0);
  return {
    total: sum('total'), completed: sum('completed'), skipped: sum('skipped'), percent: percent(sum('completed'), sum('total')),
    daily, weekly: group(daily, startOfWeek), monthly: group(daily, monthOf), categories: [...categories.values()].map((c) => ({ ...c, percent: percent(c.completed, c.total) })).sort((a, b) => b.total - a.total),
  };
}
async function foodReport(user, from, to) {
  const { meals, daysPlanned } = await food.reportData(user, from, to);
  const days = [...eachDay(from, to)].length;
  return { meals, daysPlanned, days, percent: percent(daysPlanned, days) };
}
export async function summary(user, from, to) {
  const [tasks, habitRows, careerData, foodData] = await Promise.all([taskReport(user, from, to), habits.reportData(user, from, to), career.reportData(user, from, to), foodReport(user, from, to)]);
  return { from, to, tasks, habits: habitRows, career: careerData, food: foodData };
}
