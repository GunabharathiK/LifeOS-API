import { randomUUID } from 'node:crypto';
import { on } from '../../shared/bus.js';
import { addDays, instantOf, todayKey } from '../../shared/dates.js';
import { badRequest, isDuplicateKey, notFound } from '../../shared/errors.js';
import { allUsers } from '../auth/index.js';
import * as tasks from '../tasks/index.js';
import { Notification, PushSubscription } from './model.js';
import { inQuietHours, isPushEndpoint, pushToUser } from './push.js';

const LATE_AFTER = 10 * 60_000;
const CATCH_UP = 12 * 3600_000; // after downtime, reminders older than this are dropped

const deliver = (user, n, now = new Date()) => {
  const prefs = user.preferences.notifications;
  if (!prefs.push || inQuietHours(prefs, user.timezone, now)) return 0;
  return pushToUser(user, { id: n.id, title: n.title, body: n.body, link: n.link, canComplete: !!n.taskId });
};
/** Creates a notification once per dedupeKey. Returns null if it already exists or its module is muted. */
export async function notify(user, { firedAt = new Date(), ...data }) {
  const prefs = user.preferences.notifications;
  if (prefs.mutedModules.includes(data.module ?? 'planner')) return null;
  try {
    const n = await Notification.create({ ...data, firedAt, userId: user.id, status: prefs.inApp ? 'unread' : 'read' });
    await deliver(user, n);
    return n;
  } catch (err) {
    if (isDuplicateKey(err)) return null;
    throw err;
  }
}

const clock = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
function describe(item, today, late) {
  const day = item.scheduledDate === today ? 'today' : item.scheduledDate === addDays(today, 1) ? 'tomorrow' : `on ${item.scheduledDate}`;
  const when = `${day[0].toUpperCase()}${day.slice(1)}${item.startTime ? ` at ${clock(item.startTime)}` : ''}`;
  return late ? `Missed reminder. ${when}` : when;
}
/** Creates every reminder that has come due. Safe to run repeatedly or in parallel, thanks to the unique dedupeKey. */
export async function fireDue(user, now = new Date()) {
  const today = todayKey(user.timezone, now);
  const items = await tasks.listRange(user, { from: addDays(today, -1), to: addDays(today, 8), status: 'pending', now });
  let fired = 0;
  for (const item of items) {
    if (!item.reminders.length) continue;
    const start = instantOf(item.scheduledDate, item.startTime ?? user.preferences.defaultReminderTime, user.timezone);
    for (const minutes of item.reminders) {
      const firedAt = new Date(start - minutes * 60_000);
      if (firedAt > now || now - firedAt > CATCH_UP) continue;
      if (firedAt < item.updatedAt) continue; // already in the past when it was scheduled
      const late = now - firedAt > LATE_AFTER;
      const n = await notify(user, {
        dedupeKey: `task:${item.taskId}:${item.date}:${firedAt.toISOString()}`, title: item.title, body: describe(item, today, late),
        module: item.module, type: item.sourceKey === 'deadline' ? 'deadline' : 'reminder', link: `/planner?date=${item.scheduledDate}`,
        firedAt, late, taskId: item.taskId, taskDate: item.date,
      });
      if (n) fired += 1;
    }
  }
  return fired;
}
/** Brings back snoozed notifications. The status change is atomic, so two workers can't both deliver one. */
export async function wakeSnoozed(user, now = new Date()) {
  let n;
  let count = 0;
  while ((n = await Notification.findOneAndUpdate({ userId: user.id, status: 'snoozed', snoozedUntil: { $lte: now } },
    { status: 'unread', snoozedUntil: null, firedAt: now }, { returnDocument: 'after' }))) {
    await deliver(user, n, now);
    count += 1;
  }
  return count;
}
export async function tick(now = new Date()) {
  for (const user of await allUsers()) { await fireDue(user, now); await wakeSnoozed(user, now); }
}

export async function list(user) {
  const [items, unread] = await Promise.all([
    Notification.find({ userId: user.id, status: { $ne: 'dismissed' } }).sort({ firedAt: -1 }).limit(50),
    Notification.countDocuments({ userId: user.id, status: 'unread' }),
  ]);
  return { items, unread };
}
export async function act(user, id, { action, minutes }) {
  const n = await Notification.findOne({ _id: id, userId: user.id });
  if (!n) throw notFound('Notification');
  if (action === 'snooze') n.set({ status: 'snoozed', snoozedUntil: new Date(Date.now() + minutes * 60_000) });
  else if (action === 'complete') {
    if (!n.taskId) throw badRequest('This notification has nothing to complete');
    await tasks.setStatus(user, n.taskId, n.taskDate, 'completed');
    n.status = 'done';
  } else n.status = action === 'dismiss' ? 'dismissed' : 'read';
  return n.save();
}
export const readAll = (user) => Notification.updateMany({ userId: user.id, status: 'unread' }, { status: 'read' });
/** A task finished elsewhere needs no more reminders. */
export const settleTask = (user, taskId, date) => Notification.updateMany({ userId: user.id, taskId, taskDate: date, status: { $in: ['unread', 'snoozed'] } }, { status: 'done', snoozedUntil: null });

export async function snoozeTask(user, { taskId, date, minutes }) {
  const item = await tasks.getOccurrence(user, taskId, date);
  const now = new Date();
  return Notification.create({
    userId: user.id, dedupeKey: `snooze:${randomUUID()}`, title: item.title, body: 'Snoozed reminder', module: item.module, link: `/planner?date=${item.scheduledDate}`,
    status: 'snoozed', snoozedUntil: new Date(now.getTime() + minutes * 60_000), firedAt: now, taskId, taskDate: date,
  });
}
export async function subscribe(user, { endpoint, keys }) {
  if (!isPushEndpoint(endpoint)) throw badRequest('This browser uses an unsupported push service');
  await PushSubscription.findOneAndUpdate({ endpoint }, { userId: user.id, endpoint, keys }, { upsert: true });
}
export const unsubscribe = (user, endpoint) => PushSubscription.deleteOne({ userId: user.id, endpoint });
export const testPush = (user) => pushToUser(user, { title: 'Notifications work', body: 'Reminders will reach you here, even with the app closed.', link: '/settings' });
// Finishing a task clears its other reminders.
on('task.status', ({ user, taskId, date, status }) => (status === 'pending' ? null : settleTask(user, taskId, date)));
