import { createCrudService } from '../../shared/crud.js';
import { todayKey } from '../../shared/dates.js';
import { badRequest, conflict } from '../../shared/errors.js';
import * as finance from '../finance/index.js';
import { groceryList } from '../food/index.js';
import { ShoppingItem } from './model.js';

export const items = createCrudService(ShoppingItem, { label: 'Shopping item', sort: { status: 1, list: 1, createdAt: 1 }, searchFields: ['name', 'notes'] });

/** An expense deleted in Finance no longer counts as linked. */
async function withExpense(userId, rows) {
  const live = await finance.liveTransactionIds(userId, rows.map((r) => r.transactionId).filter(Boolean));
  return rows.map((r) => ({ ...r.toJSON(), transactionId: live.has(String(r.transactionId)) ? String(r.transactionId) : null }));
}
export const list = async (userId, filter) => withExpense(userId, await items.list(userId, filter));

/** Records one purchase as one expense. Repeating the request returns the same expense. */
async function addExpense(user, item, { accountId, categoryId, paymentMethod, allowDuplicate }) {
  if (!item.actualPrice) throw badRequest('Enter what you paid to record an expense', [{ field: 'actualPrice', message: 'Enter what you paid' }]);
  const body = { type: 'expense', title: item.name, amount: item.actualPrice, date: item.purchaseDate, accountId, categoryId, ...(paymentMethod && { paymentMethod }), notes: 'From your shopping list', allowDuplicate };
  let key = `shopping:${item.id}`;
  let { transaction } = await finance.createTransaction(user, { ...body, idempotencyKey: key });
  // Each deleted expense leads to one new key, so a purchase can be recorded again after its expense was deleted.
  while (transaction.deletedAt) { key = `shopping:${transaction.id}`; ({ transaction } = await finance.createTransaction(user, { ...body, idempotencyKey: key })); }
  item.transactionId = transaction._id;
  await item.save();
}
/** Marks an item as bought. An expense is added only if the person asked for one. */
export async function purchase(user, id, { actualPrice, purchaseDate, expense }) {
  const item = await items.get(user.id, id);
  const [current] = await withExpense(user.id, [item]);
  if (current.transactionId && actualPrice !== undefined && actualPrice !== item.actualPrice) throw conflict('LINKED', 'This purchase is already an expense. Change the amount in Finance.');
  item.set({ status: 'purchased', purchaseDate: purchaseDate ?? item.purchaseDate ?? todayKey(user.timezone), ...(actualPrice !== undefined && { actualPrice }) });
  if (expense && !current.transactionId) await addExpense(user, item, expense);
  else await item.save();
  return (await withExpense(user.id, [item]))[0];
}
/** Puts an item back on the list, optionally removing its expense too. */
export async function undoPurchase(user, id, { removeExpense }) {
  const item = await items.get(user.id, id);
  const [current] = await withExpense(user.id, [item]);
  if (current.transactionId && removeExpense) await finance.deleteTransaction(user, current.transactionId);
  item.set({ status: 'needed', purchaseDate: null, actualPrice: null, transactionId: null });
  await item.save();
  return item;
}
/** Adds what the meal plan needs and the kitchen lacks. Running it again updates amounts instead of adding twice. */
export async function addFromMeals(user, from, to) {
  const need = (await groceryList(user.id, from, to)).filter((r) => !r.inPantry);
  const open = await items.list(user.id, { list: 'grocery', status: 'needed' });
  let added = 0;
  for (const r of need) {
    const same = open.find((i) => i.name.toLowerCase() === r.name.toLowerCase());
    if (same) { if (same.unit === r.unit || same.quantity === null) await items.update(user.id, same.id, { quantity: r.quantity, unit: r.unit }); }
    else { await items.create(user.id, { name: r.name, list: 'grocery', quantity: r.quantity, unit: r.unit }); added++; }
  }
  return { added, alreadyListed: need.length - added };
}
export async function dashboard(user) {
  const rows = await ShoppingItem.find({ userId: user.id, status: 'needed', list: { $ne: 'wishlist' } }).sort({ createdAt: 1 });
  return { count: rows.length, items: rows.slice(0, 5), estimated: rows.reduce((s, r) => s + (r.estimatedPrice ?? 0), 0) };
}
export const search = async (user, q) => (await items.list(user.id, { q }).limit(5)).map((i) => ({ title: i.name, subtitle: i.status === 'purchased' ? 'Bought' : 'On your shopping list', link: `/shopping?list=${i.list}&open=${i.id}` }));
