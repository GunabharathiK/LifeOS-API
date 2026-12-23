import { randomUUID } from 'node:crypto';
import { createCrudService } from '../../shared/crud.js';
import { addDays, startOfWeek } from '../../shared/dates.js';
import { badRequest } from '../../shared/errors.js';
import * as files from '../files/index.js';
import { removeLinked, syncLinked } from '../tasks/index.js';
import { mergeIngredients, scale } from './grocery.js';
import { MealPlan, PantryItem, Recipe } from './model.js';

const LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', snacks: 'Snacks', dinner: 'Dinner' };
export const recipes = createCrudService(Recipe, {
  label: 'Recipe', sort: { name: 1 }, searchFields: ['name', 'ingredients.name'],
  async check(doc, { userId }) { if (doc.photoId && doc.isModified('photoId')) await files.assertOwned(userId, [doc.photoId]); },
  afterDelete: (doc, { userId }) => MealPlan.updateMany({ userId, recipeId: doc._id }, { recipeId: null }), // planned meals keep their name
});
export const pantry = createCrudService(PantryItem, { label: 'Pantry item', sort: { name: 1 } });

async function sync(doc, { userId }) {
  await syncLinked(userId, { module: 'food', recordId: doc.id }, {
    title: doc.cookAt ? `Cook ${doc.title}` : `${LABEL[doc.meal]}: ${doc.title}`, description: `${LABEL[doc.meal]} for ${doc.servings}`, category: 'Home', date: doc.date,
    kind: doc.cookAt ? 'task' : 'event', startTime: doc.cookAt, reminders: doc.cookAt ? [0] : [], checklist: doc.cookAt ? doc.prep.map(({ id, title }) => ({ id, title })) : [],
  });
}
export const meals = createCrudService(MealPlan, {
  label: 'Meal',
  async check(doc, { userId }) {
    if (doc.recipeId && doc.isModified('recipeId')) { const r = await recipes.get(userId, doc.recipeId); doc.title ||= r.name; }
    if (!doc.title) throw badRequest('Choose a recipe or type a dish', [{ field: 'title', message: 'Choose a recipe or type a dish' }]);
    doc.prep = doc.prep.map((p) => ({ id: p.id || randomUUID(), title: p.title }));
  },
  afterSave: sync,
  afterDelete: (doc, { userId }) => removeLinked(userId, { module: 'food', recordId: doc.id }),
});
export const mealsBetween = (userId, from, to) => MealPlan.find({ userId, date: { $gte: from, $lte: to } }).sort({ date: 1, createdAt: 1 });

/** Copies last week into this week. Meals already planned are left alone, so running it twice changes nothing. */
export async function repeatPreviousWeek(userId, weekOf) {
  const start = startOfWeek(weekOf);
  const [previous, current] = await Promise.all([mealsBetween(userId, addDays(start, -7), addDays(start, -1)), mealsBetween(userId, start, addDays(start, 6))]);
  if (!previous.length) throw badRequest('Last week has no meals to copy');
  const taken = new Set(current.map((m) => `${m.date}|${m.meal}`));
  const out = [];
  for (const m of previous) {
    const date = addDays(m.date, 7);
    if (taken.has(`${date}|${m.meal}`)) continue;
    out.push(await meals.create(userId, { date, meal: m.meal, recipeId: m.recipeId, title: m.title, servings: m.servings, cookAt: m.cookAt, prep: m.prep.map((p) => ({ title: p.title })), notes: m.notes }));
  }
  return out;
}
export async function groceryList(userId, from, to) {
  const planned = (await mealsBetween(userId, from, to)).filter((m) => m.recipeId);
  const [book, stock] = await Promise.all([Recipe.find({ userId, _id: { $in: planned.map((m) => m.recipeId) } }), PantryItem.find({ userId })]);
  const byId = new Map(book.map((r) => [r.id, r]));
  const have = new Set(stock.map((p) => p.name.toLowerCase()));
  const all = planned.flatMap((m) => (byId.has(String(m.recipeId)) ? scale(byId.get(String(m.recipeId)), m.servings) : []));
  return mergeIngredients(all).map((r) => ({ ...r, inPantry: have.has(r.name.toLowerCase()) }));
}
export const search = async (user, q) => (await recipes.list(user.id, { q }).limit(6)).map((r) => ({ title: r.name, subtitle: 'Recipe', link: `/food/recipes?open=${r.id}` }));
export async function reportData(user, from, to) {
  const rows = await mealsBetween(user.id, from, to);
  return { meals: rows.length, daysPlanned: new Set(rows.map((r) => r.date)).size };
}
/** Records that refer to a stored file, for My Files. */
export const fileUses = async (userId, id) => (await Recipe.find({ userId, photoId: id })).map((r) => ({ label: r.name, link: `/food/recipes?open=${r.id}` }));
