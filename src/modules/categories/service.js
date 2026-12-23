import { badRequest, conflict } from '../../shared/errors.js';
import { createCrudService } from '../../shared/crud.js';
import { emit } from '../../shared/bus.js';
import { Category } from './model.js';

const DEFAULTS = {
  task: { personal: 'Personal', work: 'Work', career: 'Career', health: 'Health', home: 'Home', errands: 'Errands', learning: 'Learning' },
  income: { salary: 'Salary', freelancing: 'Freelancing', business: 'Business income', other_income: 'Other income' },
  expense: {
    food: 'Food', groceries: 'Groceries', transport: 'Transport', fuel: 'Fuel', beauty: 'Beauty and skincare', clothing: 'Clothing',
    career: 'Career and education', shopping: 'Shopping', bills: 'Bills', healthcare: 'Healthcare', entertainment: 'Entertainment',
    subscriptions: 'Subscriptions', other: 'Other',
  },
};
export const seedDefaults = (userId) => Category.insertMany(
  Object.entries(DEFAULTS).flatMap(([kind, set]) => Object.entries(set).map(([key, name]) => ({ userId, kind, key, name }))));

const crud = createCrudService(Category, {
  label: 'Category', sort: { kind: 1, createdAt: 1, _id: 1 },
  async check(doc, { userId, before }) {
    if (before && before.kind !== doc.kind) throw badRequest('A category cannot change kind');
    if (!doc.parentId) return;
    const parent = await Category.findOne({ _id: doc.parentId, userId });
    if (!parent || parent.kind !== doc.kind) throw badRequest('Choose a valid parent category');
    if (parent.parentId || parent.id === doc.id || (await Category.exists({ parentId: doc._id }))) throw badRequest('Subcategories can only be one level deep');
  },
});
export const { list, get, create, update } = crud;
export const byKey = (userId, kind, key) => Category.findOne({ userId, kind, key });
export async function assertCategory(userId, id, kind) {
  const c = await get(userId, id);
  if (c.kind !== kind) throw badRequest(`Choose an ${kind} category`);
  return c;
}
/** Categories in use can't be deleted: listeners add to `usage` to block it. */
export async function remove(userId, id) {
  const category = await get(userId, id);
  if (await Category.exists({ userId, parentId: id })) throw conflict('IN_USE', 'Delete its subcategories first');
  const usage = [];
  await emit('category.deleting', { userId, category, usage });
  if (usage.length) throw conflict('IN_USE', `This category is used by ${usage.join(' and ')}`);
  await category.deleteOne();
}
