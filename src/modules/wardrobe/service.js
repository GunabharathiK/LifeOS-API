import { emit } from '../../shared/bus.js';
import { createCrudService } from '../../shared/crud.js';
import { addDays, diffDays, startOfWeek } from '../../shared/dates.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import * as files from '../files/index.js';
import { Item, Outfit, Plan } from './model.js';

const checkPhoto = async (doc, userId) => { if (doc.photoId && doc.isModified('photoId')) await files.assertOwned(userId, [doc.photoId]); };
export const items = createCrudService(Item, {
  label: 'Clothing item', sort: { category: 1, name: 1 }, searchFields: ['name', 'color', 'brand'],
  check: (doc, { userId }) => checkPhoto(doc, userId),
  afterDelete: (doc, { userId }) => Outfit.updateMany({ userId }, { $pull: { itemIds: doc._id } }),
});
export const outfits = createCrudService(Outfit, {
  label: 'Outfit', sort: { name: 1 }, searchFields: ['name', 'notes'],
  async check(doc, { userId }) {
    await checkPhoto(doc, userId);
    doc.itemIds = [...new Set(doc.itemIds.map(String))];
    if (await Item.countDocuments({ userId, _id: { $in: doc.itemIds } }) !== doc.itemIds.length) throw badRequest('One of the items no longer exists');
    if (!doc.itemIds.length && !doc.photoId) throw badRequest('Add at least one item or a photo', [{ field: 'itemIds', message: 'Add at least one item or a photo' }]);
  },
  // Worn history is kept; plans for this outfit that were never worn are dropped.
  afterDelete: (doc, { userId }) => Plan.deleteMany({ userId, outfitId: doc._id, worn: false }),
});
export const plansBetween = (userId, from, to) => Plan.find({ userId, date: { $gte: from, $lte: to } }).sort({ date: 1 });

/** Plans an outfit for a day. A repeat within the user's chosen gap is refused unless they confirm it. */
export async function plan(user, date, { outfitId, notes, allowRepeat }) {
  const outfit = await outfits.get(user.id, outfitId);
  const gap = user.preferences.outfitRepeatDays;
  if (gap && !allowRepeat) {
    const near = (await Plan.find({ userId: user.id, outfitId, date: { $gte: addDays(date, -gap), $lte: addDays(date, gap), $ne: date } })).sort((a, b) => Math.abs(diffDays(a.date, date)) - Math.abs(diffDays(b.date, date)))[0];
    if (near) throw conflict('OUTFIT_REPEAT', `“${outfit.name}” is also ${near.worn ? 'worn' : 'planned'} on ${near.date}. Use it again?`, { date: near.date });
  }
  const saved = await Plan.findOneAndUpdate({ userId: user.id, date }, { $set: { outfitId, outfitName: outfit.name, worn: false, ...(notes !== undefined && { notes }) } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
  await emit('outfit.planned', { user, date, planned: true });
  return saved;
}
export async function unplan(user, date) {
  if ((await Plan.deleteOne({ userId: user.id, date })).deletedCount) await emit('outfit.planned', { user, date, planned: false });
}
export async function setWorn(user, date, worn, today) {
  if (date > today) throw badRequest("You can't mark a future outfit as worn");
  const p = await Plan.findOneAndUpdate({ userId: user.id, date }, { worn }, { returnDocument: 'after' });
  if (!p) throw notFound('Outfit plan');
  return p;
}
/** Same weekday last week; skips days already planned and outfits since deleted. */
export async function repeatPreviousWeek(user, weekOf) {
  const start = startOfWeek(weekOf);
  const previous = await plansBetween(user.id, addDays(start, -7), addDays(start, -1));
  if (!previous.length) throw badRequest('Last week has no outfits to copy');
  const taken = new Set((await plansBetween(user.id, start, addDays(start, 6))).map((p) => p.date));
  const alive = new Set((await Outfit.find({ userId: user.id }).distinct('_id')).map(String));
  const out = [];
  for (const p of previous) if (!taken.has(addDays(p.date, 7)) && alive.has(String(p.outfitId))) out.push(await plan(user, addDays(p.date, 7), { outfitId: p.outfitId, allowRepeat: true }));
  return out;
}
export async function wornStats(userId) {
  const rows = await Plan.find({ userId, worn: true }).lean();
  const out = {};
  for (const r of rows) { const s = (out[r.outfitId] ??= { times: 0, last: '' }); s.times += 1; if (r.date > s.last) s.last = r.date; }
  return out;
}
export async function dashboard(user, { today, tomorrow }) {
  const plans = await plansBetween(user.id, today, tomorrow);
  const full = async (date) => {
    const p = plans.find((x) => x.date === date);
    if (!p) return null;
    const outfit = await Outfit.findOne({ _id: p.outfitId, userId: user.id });
    const list = outfit ? await Item.find({ userId: user.id, _id: { $in: outfit.itemIds } }) : [];
    return { date, name: p.outfitName, notes: p.notes, worn: p.worn, items: list.map((i) => ({ id: i.id, name: i.name, photoId: i.photoId, available: i.available })) };
  };
  return { today: await full(today), tomorrow: await full(tomorrow) };
}
export async function search(user, q) {
  const [i, o] = await Promise.all([items.list(user.id, { q }).limit(5), outfits.list(user.id, { q }).limit(5)]);
  return [...o.map((x) => ({ title: x.name, subtitle: 'Outfit', link: `/outfits/combinations?open=${x.id}` })), ...i.map((x) => ({ title: x.name, subtitle: 'Clothing', link: `/outfits/wardrobe?open=${x.id}` }))];
}
/** Records that refer to a stored file, for My Files. */
export async function fileUses(userId, id) {
  const [i, o] = await Promise.all([Item.find({ userId, photoId: id }), Outfit.find({ userId, photoId: id })]);
  return [...i.map((x) => ({ label: x.name, link: `/outfits/wardrobe?open=${x.id}` })), ...o.map((x) => ({ label: x.name, link: `/outfits/combinations?open=${x.id}` }))];
}
