import { on } from '../../shared/bus.js';
import { createCrudService } from '../../shared/crud.js';
import { addDays, eachDay, startOfWeek, todayKey } from '../../shared/dates.js';
import { badRequest } from '../../shared/errors.js';
import { removeLinked, setLinkedStatus, syncLinked } from '../tasks/index.js';
import { Habit, HabitLog } from './model.js';
import { dayState, habitStats, isDone, isDue } from './stats.js';

export const habits = createCrudService(Habit, {
  label: 'Habit', sort: { archived: 1, createdAt: 1 }, searchFields: ['name'],
  check(doc) { if (doc.frequency === 'weekly' && doc.target > 7) throw badRequest('A week has 7 days', [{ field: 'target', message: 'At most 7 days a week' }]); },
  /** Daily habits go to the planner. A weekly target has no fixed day unless days were chosen. */
  afterSave: (doc, { userId }) => syncLinked(userId, { module: 'habits', recordId: doc.id }, doc.archived || (doc.frequency === 'weekly' && !doc.weekdays.length) ? null : {
    title: doc.name, category: 'Health', date: doc.startDate, startTime: doc.reminderTime, reminders: doc.reminderTime ? [0] : [], priority: 'low',
    recurrence: { freq: doc.weekdays.length ? 'weekly' : 'daily', interval: 1, weekdays: doc.weekdays, dates: [], until: null },
  }),
  async afterDelete(doc, { userId }) { await removeLinked(userId, { module: 'habits', recordId: doc.id }); await HabitLog.deleteMany({ habitId: doc._id }); },
});
const logsOf = async (filter) => {
  const byHabit = new Map();
  for (const l of await HabitLog.find(filter).lean()) { const k = String(l.habitId); if (!byHabit.has(k)) byHabit.set(k, new Map()); byHabit.get(k).set(l.date, l); }
  return byHabit;
};
/** Sets a day's result: count 0 clears it, skipped records a deliberate skip. */
export async function setLog(user, id, { date, count, skipped }) {
  const habit = await habits.get(user.id, id);
  if (date > todayKey(user.timezone)) throw badRequest("You can't log a future day");
  if (date < habit.startDate) throw badRequest(`This habit starts on ${habit.startDate}. Change its start date to log earlier days.`);
  if (!skipped && !count) await HabitLog.deleteOne({ habitId: id, date });
  else await HabitLog.updateOne({ habitId: id, date }, { $set: skipped ? { status: 'skipped', count: 0 } : { status: 'done', count }, $setOnInsert: { userId: user.id } }, { upsert: true });
  await setLinkedStatus(user, { module: 'habits', recordId: id }, date, skipped ? 'skipped' : isDone(habit, { status: 'done', count }) ? 'completed' : 'pending');
  return overviewOf(user, habit);
}
// Ticking the habit in the planner records it here too.
on('task.status', async ({ user, module, recordId, date, status }) => {
  if (module !== 'habits') return;
  const habit = await Habit.findOne({ _id: recordId, userId: user.id });
  if (!habit) return;
  const log = await HabitLog.findOne({ habitId: recordId, date });
  const current = isDone(habit, log) ? 'completed' : log?.status === 'skipped' ? 'skipped' : 'pending';
  if (current === status) return;
  if (status === 'pending') await HabitLog.deleteOne({ habitId: recordId, date });
  else await HabitLog.updateOne({ habitId: recordId, date }, { $set: status === 'completed' ? { status: 'done', count: habit.frequency === 'daily' ? habit.target : 1 } : { status: 'skipped', count: 0 }, $setOnInsert: { userId: user.id } }, { upsert: true });
});
const summarise = (habit, logs, today) => ({
  ...habit.toJSON(), stats: habitStats(habit, logs, today), today: { state: dayState(habit, logs.get(today), today, today), count: logs.get(today)?.count ?? 0, due: isDue(habit, today) },
  recent: [...eachDay(addDays(startOfWeek(today), -7 * 11), today)].map((date) => ({ date, state: dayState(habit, logs.get(date), date, today) })),
});
const overviewOf = async (user, habit) => summarise(habit, (await logsOf({ habitId: habit.id })).get(habit.id) ?? new Map(), todayKey(user.timezone));
export async function overview(user) {
  const [list, logs] = await Promise.all([habits.list(user.id), logsOf({ userId: user.id })]);
  return list.map((h) => summarise(h, logs.get(h.id) ?? new Map(), todayKey(user.timezone)));
}
export async function month(user, id, from, to) {
  const habit = await habits.get(user.id, id);
  const logs = (await logsOf({ habitId: id, date: { $gte: from, $lte: to } })).get(id) ?? new Map();
  const today = todayKey(user.timezone);
  return [...eachDay(from, to)].map((date) => ({ date, state: dayState(habit, logs.get(date), date, today), count: logs.get(date)?.count ?? 0 }));
}
export const dashboard = async (user) => (await overview(user)).filter((h) => !h.archived && h.today.due).map((h) => ({ id: h.id, name: h.name, target: h.target, frequency: h.frequency, state: h.today.state, count: h.today.count, streak: h.stats.streak, unit: h.stats.unit }));
/** Consistency per habit in a period, over days it was due and already passed. */
export async function reportData(user, from, to) {
  const today = todayKey(user.timezone);
  const [list, logs] = await Promise.all([habits.list(user.id), logsOf({ userId: user.id, date: { $gte: from, $lte: to } })]);
  return list.filter((h) => h.startDate <= to).map((h) => {
    const mine = logs.get(h.id) ?? new Map();
    const states = [...eachDay(from, to < today ? to : today)].map((d) => dayState(h, mine.get(d), d, today));
    const done = states.filter((s) => s === 'done').length;
    const due = h.frequency === 'weekly' ? Math.max(1, Math.round((states.length / 7) * h.target)) : states.filter((s) => ['done', 'missed', 'skipped'].includes(s)).length;
    return { id: h.id, name: h.name, done, due, percent: due ? Math.min(100, Math.round((done / due) * 100)) : 0 };
  });
}
export const search = async (user, q) => (await habits.list(user.id, { q }).limit(5)).map((h) => ({ title: h.name, subtitle: 'Habit', link: `/habits?open=${h.id}` }));
