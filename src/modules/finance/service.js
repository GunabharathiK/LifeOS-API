import { withTransaction } from '../../config/db.js';
import { on } from '../../shared/bus.js';
import { createCrudService } from '../../shared/crud.js';
import { addDays, addMonths, diffDays, monthOf, monthRange, todayKey } from '../../shared/dates.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import { contains } from '../../shared/validation.js';
import { allUsers, getUser } from '../auth/index.js';
import * as categories from '../categories/index.js';
import { notify } from '../notifications/index.js';
import { expand } from '../tasks/index.js';
import * as tasks from '../tasks/index.js';
import * as ledger from './ledger.js';
import { Account, Budget, RecurringTransaction, SavingsGoal, Transaction } from './model.js';

const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

// ---- Accounts
const accountCrud = createCrudService(Account, { label: 'Account', sort: { status: 1, createdAt: 1 }, async check(doc, { isNew }) { if (isNew) doc.currentBalance = doc.openingBalance; } });
export const accounts = {
  ...accountCrud,
  /** A new opening balance shifts the current balance by the same amount, atomically. */
  update: (userId, id, patch) => withTransaction(async (session) => {
    const a = await Account.findOne({ _id: id, userId }).session(session);
    if (!a) throw notFound('Account');
    const shift = (patch.openingBalance ?? a.openingBalance) - a.openingBalance;
    a.set(patch);
    a.currentBalance += shift;
    return a.save({ session });
  }),
  async remove(userId, id) {
    await accountCrud.get(userId, id);
    if (await Transaction.exists({ userId, $or: [{ accountId: id }, { toAccountId: id }] })) throw conflict('IN_USE', 'This account has transactions. Close it instead, so your history stays correct.');
    if (await RecurringTransaction.exists({ userId, accountId: id })) throw conflict('IN_USE', 'A recurring payment uses this account. Change that first.');
    await accountCrud.remove(userId, id);
  },
};

// ---- Transactions, with budget alerts after every change
export async function createTransaction(user, data) {
  const result = await ledger.createTransaction(user.id, data);
  if (result.created) await checkBudget(user, result.transaction.date);
  return result;
}
export async function updateTransaction(user, id, patch) { const t = await ledger.updateTransaction(user.id, id, patch); await checkBudget(user, t.date); return t; }
export const deleteTransaction = (user, id) => ledger.deleteTransaction(user.id, id);
export const { getTransaction, listTransactions, rebuildBalance, findSimilar } = ledger;

/** Which of these ledger entries still exist. */
export const liveTransactionIds = async (userId, ids) => new Set((await Transaction.find({ userId, _id: { $in: ids }, deletedAt: null }).distinct('_id')).map(String));
/** Account and category names by id, for exports. */
export const names = async (userId) => new Map([...(await accountCrud.list(userId)), ...(await categories.list(userId))].map((x) => [x.id, x.name]));

// ---- Budgets
/** Spending per top-level category; subcategories count towards their parent as well as themselves. */
async function spending(userId, from, to) {
  const [rows, cats] = await Promise.all([ledger.totalsByMonthAndCategory(userId, from, to), categories.list(userId, { kind: 'expense' })]);
  const parent = new Map(cats.map((c) => [c.id, c.parentId ? String(c.parentId) : null]));
  const byCategory = new Map();
  const add = (id, n) => byCategory.set(id, (byCategory.get(id) ?? 0) + n);
  const expense = rows.filter((r) => r._id.type === 'expense');
  for (const r of expense) { const id = String(r._id.categoryId); add(id, r.total); if (parent.get(id)) add(parent.get(id), r.total); }
  return { rows, cats, byCategory, expenses: sum(expense, (r) => r.total), income: sum(rows.filter((r) => r._id.type === 'income'), (r) => r.total) };
}
const line = (limit, spent) => ({ limit, spent, remaining: limit - spent, percent: percent(spent, limit) });
export async function budgetFor(userId, month) {
  const { from, to } = monthRange(month);
  const [budget, s] = await Promise.all([Budget.findOne({ userId, month }), spending(userId, from, to)]);
  const name = new Map(s.cats.map((c) => [c.id, c.name]));
  return {
    month, exists: !!budget, spent: s.expenses, overall: budget?.overall ? line(budget.overall, s.expenses) : null,
    categories: (budget?.limits ?? []).map((l) => ({ categoryId: String(l.categoryId), name: name.get(String(l.categoryId)) ?? 'Deleted category', ...line(l.amount, s.byCategory.get(String(l.categoryId)) ?? 0) })),
  };
}
export async function saveBudget(user, month, data) {
  for (const l of data.limits) await categories.assertCategory(user.id, l.categoryId, 'expense');
  await Budget.findOneAndUpdate({ userId: user.id, month }, { $set: data }, { upsert: true });
  await checkBudget(user, `${month}-01`);
  return budgetFor(user.id, month);
}
export async function copyBudget(user, month) {
  const last = await Budget.findOne({ userId: user.id, month: { $lt: month } }).sort({ month: -1 });
  if (!last) throw badRequest('There is no earlier budget to copy');
  if (await Budget.exists({ userId: user.id, month })) throw conflict('EXISTS', 'This month already has a budget');
  const alive = new Set((await categories.list(user.id, { kind: 'expense' })).map((c) => c.id));
  return saveBudget(user, month, { overall: last.overall, limits: last.limits.filter((l) => alive.has(String(l.categoryId))).map((l) => ({ categoryId: String(l.categoryId), amount: l.amount })) });
}
/** One alert when a limit is nearly used and one when it is passed. Changing the limit allows new alerts. */
async function checkBudget(user, date) {
  const month = monthOf(date);
  if (month !== monthOf(todayKey(user.timezone))) return;
  const b = await budgetFor(user.id, month);
  for (const row of [b.overall && { ...b.overall, id: 'overall', name: 'Monthly budget' }, ...b.categories.map((c) => ({ ...c, id: c.categoryId }))].filter(Boolean)) {
    const level = row.spent > row.limit ? 'over' : row.percent >= user.preferences.budgetWarnPercent ? 'near' : null;
    if (!level) continue;
    const money = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: user.preferences.currency, maximumFractionDigits: 0 }).format(n / 100);
    await notify(user, {
      dedupeKey: `budget:${month}:${row.id}:${level}:${row.limit}`, module: 'finance', type: 'alert', link: '/finance/budgets',
      title: level === 'over' ? `${row.name} is over its limit` : `${row.name} is ${row.percent}% used`, body: `${money(row.spent)} spent of ${money(row.limit)}`,
    });
  }
}

// ---- Recurring income and bills
const recurringKey = (id, date) => `recurring:${id}:${date}`;
export const recurring = createCrudService(RecurringTransaction, {
  label: 'Recurring entry', sort: { active: -1, title: 1 },
  async check(doc, { userId, isNew }) {
    await accountCrud.get(userId, doc.accountId);
    await categories.assertCategory(userId, doc.categoryId, doc.type);
    // Automatic posting starts from the day it is turned on; it never back-fills the past.
    if (isNew || ((doc.isModified('autoPost') || doc.isModified('active')) && doc.autoPost && doc.active)) { const { timezone } = await getUser(userId); doc.postedThrough = addDays(todayKey(timezone), -1); }
  },
  afterSave: (doc, { userId }) => tasks.syncLinked(userId, { module: 'finance', recordId: doc.id, key: 'bill' }, doc.active ? {
    title: doc.type === 'income' ? `Expect ${doc.title}` : `Pay ${doc.title}`, kind: doc.autoPost || doc.type === 'income' ? 'event' : 'task', category: 'Personal', date: doc.date, recurrence: doc.recurrence, reminders: doc.reminders,
  } : null),
  afterDelete: (doc, { userId }) => tasks.removeLinked(userId, { module: 'finance', recordId: doc.id }),
});
async function post(user, r, date, amount = r.amount) {
  const { transaction, created } = await createTransaction(user, {
    type: r.type, title: r.title, amount, date, accountId: String(r.accountId), categoryId: String(r.categoryId), paymentMethod: r.paymentMethod, merchant: r.merchant, notes: r.notes,
    idempotencyKey: recurringKey(r.id, date), allowDuplicate: true, source: { module: 'recurring', recordId: r.id },
  });
  await tasks.setLinkedStatus(user, { module: 'finance', recordId: r.id, key: 'bill' }, date, 'completed');
  return { transaction, created };
}
export async function postRecurring(user, id, { date, amount }) {
  const r = await recurring.get(user.id, id);
  if (!expand(r, date, date).length) throw badRequest('Nothing is due on that date');
  const { transaction, created } = await post(user, r, date, amount);
  if (!created) throw conflict('ALREADY_POSTED', transaction.deletedAt ? 'This payment was recorded and then deleted. Add it as a normal transaction instead.' : 'This payment is already recorded');
  return transaction;
}
/** Posts automatic entries up to today. Keys make it safe to run twice or in two processes. */
export async function postDue(user, now = new Date()) {
  const today = todayKey(user.timezone, now);
  let count = 0;
  for (const r of await RecurringTransaction.find({ userId: user.id, active: true, autoPost: true, postedThrough: { $lt: today } })) {
    if ((await accountCrud.get(user.id, r.accountId)).status === 'closed') continue;
    for (const date of expand(r, addDays(r.postedThrough, 1), today)) if ((await post(user, r, date)).created) count += 1;
    await RecurringTransaction.updateOne({ _id: r._id }, { $max: { postedThrough: today } });
  }
  return count;
}
export const tick = async (now) => { for (const u of await allUsers()) await postDue(u, now); };
/** Bills and income not recorded yet: the last month and the next 30 days, minus skipped ones. */
export async function upcoming(user) {
  const today = todayKey(user.timezone);
  const due = (await tasks.listRange(user, { from: addDays(today, -31), to: addDays(today, 30), module: 'finance' })).filter((t) => t.status !== 'skipped');
  const [posted, list] = await Promise.all([Transaction.find({ userId: user.id, idempotencyKey: { $in: due.map((t) => recurringKey(t.recordId, t.date)) } }).distinct('idempotencyKey'), recurring.list(user.id)]);
  const byId = new Map(list.map((r) => [r.id, r]));
  return due.filter((t) => byId.has(t.recordId) && !posted.includes(recurringKey(t.recordId, t.date)) && (t.date >= todayKey(user.timezone, byId.get(t.recordId).createdAt))).map((t) => {
    const r = byId.get(t.recordId);
    return { recurringId: r.id, taskId: t.taskId, title: r.title, type: r.type, amount: r.amount, date: t.date, overdue: t.date < today, autoPost: r.autoPost };
  });
}

// ---- Savings goals
export const goals = createCrudService(SavingsGoal, { label: 'Savings goal', sort: { targetDate: 1, createdAt: 1 } });
/** Money set aside is a label on savings you already hold, so it doesn't change account balances. */
export async function contribute(userId, id, { kind, amount, ...rest }) {
  await goals.get(userId, id);
  const delta = kind === 'withdraw' ? -amount : amount;
  const updated = await SavingsGoal.findOneAndUpdate(
    { _id: id, userId, 'contributions.id': { $ne: rest.id }, ...(delta < 0 && { savedAmount: { $gte: amount } }) },
    { $inc: { savedAmount: delta }, $push: { contributions: { ...rest, amount: delta } } }, { returnDocument: 'after' });
  if (updated) return updated;
  const goal = await goals.get(userId, id);
  if (goal.contributions.some((c) => c.id === rest.id)) return goal; // repeated request
  throw badRequest("You can't take out more than is saved", [{ field: 'amount', message: 'More than is saved' }]);
}

// ---- Overview and reports
export async function overview(user, month = monthOf(todayKey(user.timezone))) {
  const { from, to } = monthRange(month);
  const [list, budget, s, saved, due, recent] = await Promise.all([accountCrud.list(user.id), budgetFor(user.id, month), spending(user.id, from, to), goals.list(user.id), upcoming(user), listTransactions(user.id, { limit: 6 })]);
  const active = list.filter((a) => a.status === 'active');
  return {
    month, income: s.income, expenses: s.expenses, net: s.income - s.expenses, savings: sum(saved, (g) => g.savedAmount), accounts: active,
    available: sum(active.filter((a) => a.type !== 'credit_card'), (a) => a.currentBalance), owed: -sum(active.filter((a) => a.type === 'credit_card' && a.currentBalance < 0), (a) => a.currentBalance),
    budget: budget.overall, budgetCategories: budget.categories, upcoming: due, recent: recent.items,
  };
}
export async function report(user, from, to) {
  const days = diffDays(to, from) + 1;
  const back = ledger.previousRange(from, days);
  const [s, prev, accountsNow, goalList] = await Promise.all([spending(user.id, from, to), spending(user.id, back.from, back.to), accountCrud.list(user.id), goals.list(user.id)]);
  const months = [];
  for (let m = monthOf(from); m <= monthOf(to); m = addMonths(m, 1)) {
    const of = (type) => sum(s.rows.filter((r) => r._id.month === m && r._id.type === type), (r) => r.total);
    months.push({ month: m, income: of('income'), expenses: of('expense') });
  }
  const budgets = await Promise.all(months.slice(-12).map(async ({ month }) => { const b = await budgetFor(user.id, month); return b.overall && { month, ...b.overall }; }));
  const net = s.income - s.expenses;
  return {
    income: s.income, expenses: s.expenses, net, savingsRate: s.income ? Math.round((net / s.income) * 100) : null, previous: { ...back, income: prev.income, expenses: prev.expenses },
    months, budgets: budgets.filter(Boolean), goals: goalList.map((g) => ({ name: g.name, saved: g.savedAmount, target: g.targetAmount })),
    categories: s.cats.filter((c) => !c.parentId && s.byCategory.get(c.id)).map((c) => ({ id: c.id, name: c.name, total: s.byCategory.get(c.id), previous: prev.byCategory.get(c.id) ?? 0, percent: percent(s.byCategory.get(c.id), s.expenses) })).sort((a, b) => b.total - a.total),
    accounts: accountsNow.map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.currentBalance, status: a.status })),
  };
}
export async function search(user, q) {
  const [t, a] = await Promise.all([listTransactions(user.id, { q, limit: 6 }), Account.find({ userId: user.id, name: contains(q) }).limit(3)]);
  return [...t.items.map((x) => ({ title: x.title, subtitle: `${x.date}, ${(x.amount / 100).toLocaleString('en-IN')}`, link: `/finance/transactions?open=${x.id}` })), ...a.map((x) => ({ title: x.name, subtitle: 'Account', link: `/finance/accounts?open=${x.id}` }))];
}
on('category.deleting', async ({ userId, category, usage }) => {
  if (await Transaction.exists({ userId, categoryId: category._id, deletedAt: null })) usage.push('transactions');
  if (await Budget.exists({ userId, 'limits.categoryId': category._id })) usage.push('budgets');
  if (await RecurringTransaction.exists({ userId, categoryId: category._id })) usage.push('recurring payments');
});
/** Records that refer to a stored file, for My Files. */
export const fileUses = async (userId, id) => (await Transaction.find({ userId, attachments: id, deletedAt: null })).map((t) => ({ label: `${t.title}, ${t.date}`, link: `/finance/transactions?open=${t.id}` }));
