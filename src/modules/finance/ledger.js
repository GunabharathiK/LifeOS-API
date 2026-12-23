import { withTransaction } from '../../config/db.js';
import { addDays } from '../../shared/dates.js';
import { AppError, badRequest, conflict, isDuplicateKey, notFound } from '../../shared/errors.js';
import { contains } from '../../shared/validation.js';
import * as activity from '../activity/index.js';
import * as categories from '../categories/index.js';
import * as files from '../files/index.js';
import { Account, Transaction } from './model.js';

/** How a ledger entry changes balances. Transfers move money and are neither income nor expense. */
export function effectsOf(t) {
  if (t.type === 'income') return [[String(t.accountId), t.amount]];
  if (t.type === 'expense') return [[String(t.accountId), -t.amount]];
  return [[String(t.accountId), -t.amount], [String(t.toAccountId), t.amount]];
}
async function applyDeltas(userId, deltas, session) {
  const net = new Map();
  for (const [id, d] of deltas) net.set(id, (net.get(id) ?? 0) + d);
  // Fixed order, so two transfers in opposite directions can't deadlock.
  for (const [id, d] of [...net].filter(([, v]) => v !== 0).sort(([a], [b]) => a.localeCompare(b))) {
    const r = await Account.updateOne({ _id: id, userId }, { $inc: { currentBalance: d } }, { session });
    if (!r.matchedCount) throw notFound('Account');
  }
}
/** Checks the merged entry and clears fields its type doesn't use. */
async function normalise(userId, t, before) {
  const field = (f, message) => badRequest(message, [{ field: f, message }]);
  const used = t.type === 'transfer' ? [t.accountId, t.toAccountId] : [t.accountId];
  if (t.type === 'transfer') {
    if (!t.toAccountId) throw field('toAccountId', 'Choose the account that receives the money');
    if (String(t.toAccountId) === String(t.accountId)) throw field('toAccountId', 'Choose two different accounts');
    t.categoryId = null; t.merchant = '';
  } else {
    if (!t.categoryId) throw field('categoryId', 'Choose a category');
    await categories.assertCategory(userId, t.categoryId, t.type);
    t.toAccountId = null;
  }
  for (const id of used) {
    const a = await Account.findOne({ _id: id, userId });
    if (!a) throw notFound('Account');
    const already = before && [before.accountId, before.toAccountId].some((x) => String(x) === String(id));
    if (a.status === 'closed' && !already) throw badRequest(`${a.name} is closed`);
  }
  if (t.attachments?.length) await files.assertOwned(userId, t.attachments);
  return t;
}
const rupees = (n) => (n / 100).toFixed(2);
const summary = (t) => `${t.title}: ${rupees(t.amount)} (${t.type})`;
const snapshot = (t) => ({ type: t.type, title: t.title, amount: t.amount, date: t.date, accountId: String(t.accountId), toAccountId: t.toAccountId ? String(t.toAccountId) : null, categoryId: t.categoryId ? String(t.categoryId) : null });

/** The entry this one probably repeats: the same bank reference, or the same amount, day, account and name. */
export async function findSimilar(userId, t) {
  const live = { userId, deletedAt: null };
  if (t.reference) { const same = await Transaction.findOne({ ...live, reference: t.reference }); if (same) return same; }
  const names = [t.merchant, t.title].filter(Boolean).map((n) => n.trim().toLowerCase());
  const near = await Transaction.find({ ...live, type: t.type, amount: t.amount, date: t.date, ...(t.accountId && { accountId: t.accountId }) });
  return near.find((x) => [x.merchant, x.title].some((n) => n && names.includes(n.trim().toLowerCase()))) ?? null;
}
/**
 * Adds a ledger entry and changes balances atomically.
 * With an idempotencyKey, repeating the call returns the first entry instead of posting again.
 */
export async function createTransaction(userId, { allowDuplicate, ...data }) {
  const findByKey = () => (data.idempotencyKey ? Transaction.findOne({ userId, idempotencyKey: data.idempotencyKey }) : null);
  const existing = await findByKey();
  if (existing) return { transaction: existing, created: false };
  await normalise(userId, data);
  if (!allowDuplicate) {
    const similar = await findSimilar(userId, data);
    if (similar) throw conflict('POSSIBLE_DUPLICATE', `This looks like “${similar.title}” for ${rupees(similar.amount)} on ${similar.date}, which is already recorded. Add it anyway?`, { id: similar.id });
  }
  try {
    const transaction = await withTransaction(async (session) => {
      const [t] = await Transaction.create([{ ...data, userId }], { session });
      await applyDeltas(userId, effectsOf(t), session);
      await activity.record(userId, { module: 'finance', action: 'created', recordId: t.id, summary: summary(t), data: snapshot(t) }, session);
      return t;
    });
    return { transaction, created: true };
  } catch (err) {
    if (isDuplicateKey(err) && data.idempotencyKey) return { transaction: await findByKey(), created: false };
    throw err;
  }
}
export async function getTransaction(userId, id) {
  const t = await Transaction.findOne({ _id: id, userId, deletedAt: null });
  if (!t) throw notFound('Transaction');
  return t;
}
/** Reverses the old effect and applies the new one in the same database transaction. */
export async function updateTransaction(userId, id, patch) {
  const before = (await getTransaction(userId, id)).toObject();
  const merged = await normalise(userId, { ...before, ...patch }, before);
  return withTransaction(async (session) => {
    const t = await Transaction.findOne({ _id: id, userId, deletedAt: null }).session(session);
    if (!t) throw notFound('Transaction');
    if (t.updatedAt.getTime() !== before.updatedAt.getTime()) throw new AppError(409, 'STALE', 'This entry was just changed somewhere else. Reload and try again.');
    const undo = effectsOf(t).map(([a, d]) => [a, -d]);
    const { _id, userId: _u, createdAt, updatedAt, __v, ...fields } = merged;
    t.set(fields);
    await t.save({ session });
    await applyDeltas(userId, [...undo, ...effectsOf(t)], session);
    await activity.record(userId, { module: 'finance', action: 'edited', recordId: id, summary: summary(t), data: { from: snapshot(before), to: snapshot(t) } }, session);
    return t;
  });
}
export async function deleteTransaction(userId, id) {
  return withTransaction(async (session) => {
    const t = await Transaction.findOneAndUpdate({ _id: id, userId, deletedAt: null }, { deletedAt: new Date() }, { session });
    if (!t) throw notFound('Transaction');
    await applyDeltas(userId, effectsOf(t).map(([a, d]) => [a, -d]), session);
    await activity.record(userId, { module: 'finance', action: 'deleted', recordId: id, summary: summary(t), data: snapshot(t) }, session);
    return t;
  });
}
export async function listTransactions(userId, { from, to, type, accountId, categoryId, q, page = 1, limit = 50 }) {
  const and = [];
  if (accountId) and.push({ $or: [{ accountId }, { toAccountId: accountId }] });
  if (q) and.push({ $or: ['title', 'merchant', 'notes', 'reference'].map((f) => ({ [f]: contains(q) })) });
  if (categoryId) and.push({ categoryId: { $in: [categoryId, ...(await categories.list(userId, { parentId: categoryId })).map((c) => c.id)] } });
  const where = { userId, deletedAt: null, ...(type && { type }), ...((from || to) && { date: { ...(from && { $gte: from }), ...(to && { $lte: to }) } }), ...(and.length && { $and: and }) };
  const [items, total] = await Promise.all([Transaction.find(where).sort({ date: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit), Transaction.countDocuments(where)]);
  return { items, total, page, pages: Math.max(1, Math.ceil(total / limit)) };
}
/** Balance worked out again from the opening balance and every ledger entry. */
export async function rebuildBalance(userId, accountId) {
  return withTransaction(async (session) => {
    const account = await Account.findOne({ _id: accountId, userId }).session(session);
    if (!account) throw notFound('Account');
    const rows = await Transaction.find({ userId, deletedAt: null, $or: [{ accountId }, { toAccountId: accountId }] }).session(session);
    const balance = rows.flatMap(effectsOf).filter(([a]) => a === String(accountId)).reduce((s, [, d]) => s + d, account.openingBalance);
    const difference = balance - account.currentBalance;
    if (difference) { account.currentBalance = balance; await account.save({ session }); }
    return { balance, difference };
  });
}
export const totalsByMonthAndCategory = (userId, from, to) => Transaction.aggregate([
  { $match: { userId: Account.base.Types.ObjectId.createFromHexString(String(userId)), deletedAt: null, type: { $ne: 'transfer' }, date: { $gte: from, $lte: to } } },
  { $group: { _id: { month: { $substrBytes: ['$date', 0, 7] }, type: '$type', categoryId: '$categoryId' }, total: { $sum: '$amount' }, count: { $sum: 1 } } },
]);
export const previousRange = (from, days) => ({ from: addDays(from, -days), to: addDays(from, -1) });
