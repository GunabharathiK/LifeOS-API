import { randomUUID } from 'node:crypto';
import { withTransaction } from '../../config/db.js';
import { emit } from '../../shared/bus.js';
import { addDays, instantOf, todayKey } from '../../shared/dates.js';
import { badRequest, conflict, isDuplicateKey, notFound } from '../../shared/errors.js';
import { Occurrence, Task } from './model.js';
import { expand, isRecurring, occursOn } from './recurrence.js';

const OVERRIDABLE = ['title', 'description', 'startTime', 'endTime', 'priority', 'notes', 'reminders', 'category'];
const SNAPSHOT = ['title', 'kind', 'category', 'startTime', 'endTime', 'priority'];
const SETTLED = ['completed', 'skipped'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const withIds = (list) => list?.map((i) => ({ id: i.id || randomUUID(), title: i.title, link: i.link || undefined }));

function checkTimes({ startTime, endTime }) {
  if (endTime && !startTime) throw badRequest('Add a start time first', [{ field: 'startTime', message: 'Add a start time first' }]);
  if (endTime && endTime <= startTime) throw badRequest('End time must be after start time', [{ field: 'endTime', message: 'Must be after start time' }]);
}
async function getTask(userId, id) {
  const task = await Task.findOne({ _id: id, userId, deleted: false });
  if (!task) throw notFound('Task');
  return task;
}

/** Combines a task, a date and any stored exception into the shape every screen uses. */
function toView(task, date, occ, tz, now) {
  const settled = SETTLED.includes(occ?.status);
  const v = { ...pick(task, OVERRIDABLE), ...occ?.overrides, ...(settled ? occ.snapshot : null) };
  const scheduledDate = occ?.movedTo ?? date;
  const status = occ?.status ?? 'pending';
  const recurring = isRecurring(task);
  const late = status === 'pending' && instantOf(scheduledDate, v.endTime ?? v.startTime ?? '23:59', tz) < now;
  const pastDay = scheduledDate < todayKey(tz, now);
  return {
    id: `${task.id}:${date}`, taskId: task.id, date, scheduledDate, ...v, kind: task.kind, status,
    completedAt: occ?.completedAt ?? null, recurring, recurrence: task.recurrence,
    overdue: task.kind === 'task' && late && !(recurring && pastDay), // a missed repeat is history, not a debt
    missed: task.kind === 'task' && late && recurring && pastDay,
    checklist: task.checklist.map((c) => ({ id: c.id, title: c.title, link: c.link, done: status === 'completed' || !!occ?.checked?.includes(c.id) })),
    module: task.source?.module ?? 'planner', recordId: task.source?.recordId ?? null, sourceKey: task.source?.key ?? null,
    createdAt: task.createdAt, updatedAt: task.updatedAt,
  };
}
const byTime = (a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || (a.startTime ?? '99').localeCompare(b.startTime ?? '99') || a.title.localeCompare(b.title);

/** Every occurrence between two dates, across all modules. The calendar, dashboard and reminders all read this. */
export async function listRange(user, { from, to, category, module, status, q, oneOff = false, now = new Date() }) {
  const inRange = { $gte: from, $lte: to };
  const [tasks, occs] = await Promise.all([
    Task.find({ userId: user.id, deleted: false, ...(oneOff ? { date: inRange, 'recurrence.freq': 'none' } : { $or: [{ date: inRange }, { 'recurrence.freq': { $ne: 'none' } }] }) }),
    // Plain objects: a long history makes this the largest read in the app.
    Occurrence.find({ userId: user.id, $or: [{ date: inRange }, { movedTo: inRange }] }).lean(),
  ]);
  const occByTask = new Map();
  for (const o of occs) {
    const key = String(o.taskId);
    if (!occByTask.has(key)) occByTask.set(key, new Map());
    occByTask.get(key).set(o.date, o);
  }
  const needle = q?.toLowerCase();
  const out = [];
  for (const task of tasks) {
    const exceptions = occByTask.get(task.id) ?? new Map();
    const dates = new Set(expand(task, from, to));
    for (const [d, o] of exceptions) if (o.movedTo || SETTLED.includes(o.status)) dates.add(d);
    for (const d of dates) {
      const occ = exceptions.get(d);
      if (occ?.status === 'cancelled') continue;
      const v = toView(task, d, occ, user.timezone, now);
      if (v.scheduledDate < from || v.scheduledDate > to) continue;
      if (category && v.category !== category) continue;
      if (module && v.module !== module) continue;
      if (status && v.status !== status) continue;
      if (needle && !`${v.title} ${v.description} ${v.notes}`.toLowerCase().includes(needle)) continue;
      out.push(v);
    }
  }
  return out.sort(byTime);
}

export async function listOverdue(user, now = new Date()) {
  const today = todayKey(user.timezone, now);
  // A missed repeat is never overdue, so past days only need one-off tasks.
  const [past, current] = await Promise.all([listRange(user, { from: addDays(today, -365), to: addDays(today, -1), oneOff: true, now }), listRange(user, { from: today, to: today, now })]);
  return [...past, ...current].filter((t) => t.overdue);
}
export async function getOccurrence(user, taskId, date, now = new Date()) {
  const task = await getTask(user.id, taskId);
  const occ = await Occurrence.findOne({ taskId, date });
  if (!occ && !occursOn(task, date)) throw notFound('Task on this date');
  return toView(task, date, occ, user.timezone, now);
}

export async function createTask(user, data) {
  checkTimes(data);
  const task = await Task.create({ ...data, checklist: withIds(data.checklist) ?? [], userId: user.id });
  const first = isRecurring(task) ? expand(task, task.recurrence.freq === 'dates' ? [...task.recurrence.dates].sort()[0] : task.date, addDays(task.date, 800))[0] : task.date;
  if (!first) { await task.deleteOne(); throw badRequest('This repeat rule never falls on a date'); }
  return getOccurrence(user, task.id, first);
}

export async function updateTask(user, id, patch, { scope, date }) {
  const task = await getTask(user.id, id);
  const recurring = isRecurring(task);
  if (task.source && !(recurring && scope === 'this')) {
    throw conflict('MANAGED_BY_MODULE', 'This entry is managed by its own module. Open it there to change it.', { module: task.source.module, recordId: task.source.recordId });
  }
  if (recurring && scope !== 'all' && !date) throw badRequest('Choose which occurrence to change');
  if (patch.checklist) patch.checklist = withIds(patch.checklist);

  if (recurring && scope === 'this') {
    const occ = (await Occurrence.findOne({ taskId: id, date })) ?? new Occurrence({ userId: user.id, taskId: id, date });
    if (occ.isNew && !occursOn(task, date)) throw notFound('Task on this date');
    const overrides = { ...occ.overrides, ...pick(patch, OVERRIDABLE) };
    checkTimes({ ...pick(task, OVERRIDABLE), ...overrides });
    occ.overrides = overrides;
    if (patch.date) occ.movedTo = patch.date === date ? null : patch.date;
    await occ.save();
    return getOccurrence(user, id, date);
  }

  if (recurring && scope === 'future' && date > task.date) {
    const newDate = patch.date ?? date;
    const next = new Task({ ...task.toObject(), _id: undefined, createdAt: undefined, updatedAt: undefined, seriesId: task.seriesId ?? task._id });
    next.set({ ...patch, date: newDate });
    checkTimes(next);
    await withTransaction(async (session) => {
      next.isNew = true;
      await next.save({ session });
      await Task.updateOne({ _id: id }, { 'recurrence.until': addDays(date, -1), seriesId: next.seriesId }, { session });
      await Occurrence.deleteMany({ taskId: id, date: { $gte: date }, status: { $in: ['pending', 'cancelled'] } }, { session });
      await Occurrence.updateMany({ taskId: id, date: { $gte: date } }, { taskId: next._id }, { session });
    });
    const first = expand(next, newDate, addDays(newDate, 800))[0];
    if (!first) return null;
    return getOccurrence(user, next.id, first);
  }

  // The whole series, or a one-off. A series keeps its start date so earlier history still belongs to it.
  const oldDate = task.date;
  if (recurring && scope === 'all' && isRecurring({ recurrence: patch.recurrence ?? task.recurrence })) delete patch.date;
  task.set(patch);
  checkTimes(task);
  await task.save();
  if (!recurring && task.date !== oldDate) await moveOneOff(task, oldDate);
  if (patch.recurrence) await pruneExceptions(task);
  const shown = [date, task.date].find((d) => d && occursOn(task, d)) ?? expand(task, task.date, addDays(task.date, 800))[0];
  return shown ? getOccurrence(user, id, shown) : null;
}
async function moveOneOff(task, oldDate) {
  await Occurrence.deleteMany({ taskId: task._id, date: task.date });
  await Occurrence.updateOne({ taskId: task._id, date: oldDate }, { date: task.date });
}
async function pruneExceptions(task) {
  const open = await Occurrence.find({ taskId: task._id, status: { $in: ['pending', 'cancelled'] } });
  await Occurrence.deleteMany({ _id: { $in: open.filter((o) => !occursOn(task, o.date)).map((o) => o._id) } });
}

export async function deleteTask(user, id, { scope, date }) {
  const task = await getTask(user.id, id);
  const recurring = isRecurring(task);
  if (task.source && !(recurring && scope === 'this')) {
    throw conflict('MANAGED_BY_MODULE', 'This entry is managed by its own module. Delete it there.', { module: task.source.module, recordId: task.source.recordId });
  }
  if (recurring && scope !== 'all' && !date) throw badRequest('Choose which occurrence to delete');
  if (recurring && scope === 'this') {
    await Occurrence.updateOne({ taskId: id, date }, { $set: { status: 'cancelled' }, $setOnInsert: { userId: user.id } }, { upsert: true });
  } else if (recurring && scope === 'future' && date > task.date) {
    await Task.updateOne({ _id: id }, { 'recurrence.until': addDays(date, -1) });
    await Occurrence.deleteMany({ taskId: id, date: { $gte: date }, status: { $in: ['pending', 'cancelled'] } });
  } else await retire(task);
}
/** Tasks with recorded results are hidden, not erased, so reports stay correct. */
async function retire(task) {
  if (await Occurrence.exists({ taskId: task._id, status: { $in: SETTLED } })) {
    task.deleted = true;
    await task.save();
  } else {
    await Occurrence.deleteMany({ taskId: task._id });
    await task.deleteOne();
  }
}

export async function setStatus(user, id, date, status) {
  const before = await getOccurrence(user, id, date);
  if (before.status === status) return before;
  const settled = SETTLED.includes(status);
  const set = { status, completedAt: status === 'completed' ? new Date() : null, snapshot: settled ? pick(before, SNAPSHOT) : null };
  if (status === 'pending' && before.checklist.length && before.status === 'completed') set.checked = [];
  await Occurrence.updateOne({ taskId: id, date }, { $set: set, $setOnInsert: { userId: user.id } }, { upsert: true });
  await emit('task.status', { user, taskId: id, date, status, module: before.module, recordId: before.recordId, key: before.sourceKey });
  return getOccurrence(user, id, date);
}

export async function setChecklistItem(user, id, date, itemId, done) {
  const view = await getOccurrence(user, id, date);
  if (!view.checklist.some((c) => c.id === itemId)) throw notFound('Checklist item');
  const checked = view.checklist.filter((c) => (c.id === itemId ? done : c.done)).map((c) => c.id);
  await Occurrence.updateOne({ taskId: id, date }, { $set: { checked }, $setOnInsert: { userId: user.id } }, { upsert: true });
  const all = checked.length === view.checklist.length;
  if (all) return setStatus(user, id, date, 'completed');
  if (view.status === 'completed') {
    await setStatus(user, id, date, 'pending');
    await Occurrence.updateOne({ taskId: id, date }, { checked });
  }
  return getOccurrence(user, id, date);
}

// ---- Interface for other modules ----------------------------------------------------------------

const sourceFilter = (userId, { module, recordId, key = 'main' }) => ({
  userId, deleted: false, 'source.module': module, 'source.recordId': String(recordId), 'source.key': key,
});

/** Creates or updates the single schedule entry belonging to a module record. Pass null to remove it. */
export async function syncLinked(userId, source, data) {
  const filter = sourceFilter(userId, source);
  const task = await Task.findOne(filter);
  if (!data) { if (task) await retire(task); return null; }
  checkTimes(data);
  const next = { ...data, ...(data.checklist && { checklist: withIds(data.checklist) }) };
  if (!task) {
    try {
      return await Task.create({ ...next, userId, source: { module: source.module, recordId: String(source.recordId), key: source.key ?? 'main' } });
    } catch (err) {
      if (isDuplicateKey(err)) return syncLinked(userId, source, data); // created by a parallel request
      throw err;
    }
  }
  const oldDate = task.date;
  const wasRecurring = isRecurring(task);
  task.set(next);
  if (wasRecurring && isRecurring(task) && task.recurrence.interval === 1 && oldDate < task.date && task.recurrence.freq !== 'monthly') task.date = oldDate;
  await task.save();
  if (!wasRecurring && !isRecurring(task) && task.date !== oldDate) await Occurrence.deleteMany({ taskId: task._id }); // rescheduled: open again
  else if (isRecurring(task)) await pruneExceptions(task);
  return task;
}
export async function removeLinked(userId, { module, recordId }) {
  for (const t of await Task.find({ userId, deleted: false, 'source.module': module, 'source.recordId': String(recordId) })) await retire(t);
}
export async function setLinkedStatus(user, source, date, status) {
  const task = await Task.findOne(sourceFilter(user.id, source));
  if (!task || (!occursOn(task, date) && !(await Occurrence.exists({ taskId: task._id, date })))) return null;
  return setStatus(user, task.id, date, status);
}
/** Results per day, including tasks deleted since. Used by reports. */
export const settledHistory = (userId, from, to) => Occurrence.find({ userId, status: { $in: SETTLED }, date: { $gte: from, $lte: to } }).lean();

export async function search(user, q) {
  const today = todayKey(user.timezone);
  const seen = new Set();
  const hits = await listRange(user, { from: addDays(today, -60), to: addDays(today, 120), q });
  // Nearest occurrence of each task first, one hit per task.
  const near = (t) => Math.abs(new Date(t.scheduledDate) - new Date(today));
  return hits.filter((t) => t.module === 'planner').sort((a, b) => near(a) - near(b))
    .filter((t) => !seen.has(t.taskId) && seen.add(t.taskId)).slice(0, 8)
    .map((t) => ({ title: t.title, subtitle: t.scheduledDate, link: `/planner?date=${t.scheduledDate}` }));
}
