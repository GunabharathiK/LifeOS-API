import { randomUUID } from 'node:crypto';
import { on } from '../../shared/bus.js';
import { createCrudService } from '../../shared/crud.js';
import { addDays, todayKey } from '../../shared/dates.js';
import { badRequest, conflict } from '../../shared/errors.js';
import { getUser } from '../auth/index.js';
import { expand, listRange, removeLinked, setChecklistItem, syncLinked } from '../tasks/index.js';
import { MAX_EXTRA_TIMES, Routine } from './model.js';
import { STARTERS } from './starters.js';

/** An extra time starts on the first scheduled day after it was added, which keeps "every 2 days" in step. */
function extraStart(doc, since) {
  if (since <= doc.date || doc.recurrence.freq === 'monthly') return doc.date;
  return expand(doc, since, addDays(since, 800))[0] ?? doc.date;
}
export const routines = createCrudService(Routine, {
  label: 'Routine', sort: { startTime: 1, createdAt: 1 }, searchFields: ['name'],
  async check(doc, { userId, isNew, before }) {
    doc.steps = doc.steps.map((s) => ({ id: s.id || randomUUID(), title: s.title, link: s.link || undefined }));
    if (!doc.extraTimes.length) { doc.extraSince = []; return; }
    if (!doc.startTime) throw badRequest('Choose the 1st time', [{ field: 'startTime', message: 'Choose the 1st time' }]);
    if (new Set([doc.startTime, ...doc.extraTimes]).size <= doc.extraTimes.length) throw badRequest('Each time of the day must be different', [{ field: 'extraTimes', message: 'Each time must be different' }]);
    const added = isNew ? doc.date : todayKey((await getUser(userId)).timezone);
    doc.extraSince = doc.extraTimes.map((_, i) => before?.extraSince?.[i] ?? added);
  },
  /** The planner entry is what gets ticked off, repeated and reminded; the routine only describes it. Each time of the day has its own. */
  async afterSave(doc, { userId }) {
    const source = { module: doc.module, recordId: doc.id };
    const entry = { title: doc.name, category: 'Personal', date: doc.date, startTime: doc.startTime, recurrence: doc.recurrence, reminders: doc.reminders, checklist: doc.steps.map(({ id, title, link }) => ({ id, title, link })), notes: doc.notes };
    await syncLinked(userId, source, doc.active ? entry : null);
    for (let i = 0; i < MAX_EXTRA_TIMES; i += 1) {
      const startTime = doc.extraTimes[i];
      await syncLinked(userId, { ...source, key: `time-${i + 2}` }, doc.active && startTime ? { ...entry, startTime, date: extraStart(doc, doc.extraSince[i]) } : null);
    }
  },
  afterDelete: (doc, { userId }) => removeLinked(userId, { module: doc.module, recordId: doc.id }),
});

/** Creates the suggested routines, only when the user asks and has none. */
export async function addStarters(user, module) {
  if (await Routine.exists({ userId: user.id, module })) throw conflict('ALREADY_SET_UP', 'You already have routines here');
  const date = todayKey(user.timezone);
  const out = [];
  for (const r of STARTERS[module]) out.push(await routines.create(user.id, { ...r, module, date }));
  return out;
}
/** Planning tomorrow's outfit ticks that step in tonight's routine. */
on('outfit.planned', async ({ user, date, planned }) => {
  const night = addDays(date, -1);
  for (const item of await listRange(user, { from: night, to: night, module: 'night' })) {
    const step = item.checklist.find((c) => c.link === '/outfits');
    if (step && step.done !== planned && item.status !== 'skipped') await setChecklistItem(user, item.taskId, item.date, step.id, planned);
  }
});
export const search = async (user, q) => (await routines.list(user.id, { q }).limit(5)).map((r) => ({ title: r.name, subtitle: 'Routine', link: `/${r.module === 'night' ? 'night-routine' : 'beauty'}?open=${r.id}` }));
