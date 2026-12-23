import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, addMonths, monthOf, todayKey } from '../../src/shared/dates.js';
import { looksSecret } from '../../src/modules/finance/schemas.js';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
const today = todayKey('Asia/Kolkata');
const month = monthOf(today);
let me; let cat;
const setup = async (email) => {
  const c = await signIn(ctx, email);
  const cats = (await c.get('/categories')).body;
  return [c, (kind, key) => cats.find((x) => x.kind === kind && x.key === key).id];
};
const account = async (c, name, openingBalance = 0, type = 'savings') => (await c.post('/finance/accounts', { name, type, openingBalance })).body;
const balance = async (c, a) => (await c.get(`/finance/accounts/${a.id}`)).body.currentBalance;
beforeAll(async () => { [me, cat] = await setup(); });
const expense = (a, amount, over = {}) => ({ type: 'expense', title: 'Lunch', amount, date: today, accountId: a.id, categoryId: cat('expense', 'food'), ...over });

describe('ledger', () => {
  it('income adds, expenses subtract, transfers move, and transfers are not income or expense', async () => {
    const bank = await account(me, 'Bank', 100000); const cash = await account(me, 'Cash', 0, 'cash');
    await me.post('/finance/transactions', { type: 'income', title: 'Salary', amount: 5000000, date: today, accountId: bank.id, categoryId: cat('income', 'salary') });
    await me.post('/finance/transactions', expense(bank, 25050));
    const t = await me.post('/finance/transactions', { type: 'transfer', title: 'ATM', amount: 200000, date: today, accountId: bank.id, toAccountId: cash.id });
    expect(t.status).toBe(201);
    expect([await balance(me, bank), await balance(me, cash)]).toEqual([4874950, 200000]);
    expect((await me.get('/finance/overview')).body).toMatchObject({ income: 5000000, expenses: 25050, net: 4974950, available: 5074950 });
  });
  it('recalculates on edit, on moving between accounts and types, and on delete', async () => {
    const a = await account(me, 'A', 10000); const b = await account(me, 'B', 10000);
    const t = (await me.post('/finance/transactions', expense(a, 1000, { title: 'Edit me' }))).body;
    await me.patch(`/finance/transactions/${t.id}`, { amount: 2500 });
    expect(await balance(me, a)).toBe(7500);
    await me.patch(`/finance/transactions/${t.id}`, { accountId: b.id });
    expect([await balance(me, a), await balance(me, b)]).toEqual([10000, 7500]);
    await me.patch(`/finance/transactions/${t.id}`, { type: 'transfer', accountId: a.id, toAccountId: b.id });
    expect([await balance(me, a), await balance(me, b)]).toEqual([7500, 12500]);
    await me.del(`/finance/transactions/${t.id}`);
    expect([await balance(me, a), await balance(me, b)]).toEqual([10000, 10000]);
    expect((await me.del(`/finance/transactions/${t.id}`)).status).toBe(404);
    expect((await me.get(`/activity?module=finance&recordId=${t.id}`)).body.map((x) => x.action)).toEqual(['deleted', 'edited', 'edited', 'edited', 'created']);
  });
  it('stays exact under 20 parallel opposite transfers and a parallel double submit', async () => {
    const a = await account(me, 'P1', 1000000); const b = await account(me, 'P2', 1000000);
    const moves = Array.from({ length: 20 }, (_, i) => me.post('/finance/transactions', { type: 'transfer', title: `T${i}`, amount: 100 + i, date: today, accountId: (i % 2 ? a : b).id, toAccountId: (i % 2 ? b : a).id }));
    expect((await Promise.all(moves)).every((r) => r.status === 201)).toBe(true);
    const [x, y] = [await balance(me, a), await balance(me, b)];
    expect([x + y, x]).toEqual([2000000, 999990]);
    const twice = await Promise.all([1, 2, 3].map(() => me.post('/finance/transactions', expense(a, 5000, { title: 'Once', idempotencyKey: 'form-key-1', allowDuplicate: true }))));
    expect(twice.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(await balance(me, a)).toBe(x - 5000);
    expect((await me.post(`/finance/accounts/${a.id}/rebuild`)).body).toEqual({ balance: x - 5000, difference: 0 });
  });
  it('changes nothing when a transfer fails', async () => {
    const a = await account(me, 'Solo', 5000);
    const r = await me.post('/finance/transactions', { type: 'transfer', title: 'x', amount: 100, date: today, accountId: a.id, toAccountId: 'a'.repeat(24) });
    expect(r.status).toBe(404);
    expect((await me.post('/finance/transactions', { type: 'transfer', title: 'x', amount: 100, date: today, accountId: a.id, toAccountId: a.id })).status).toBe(400);
    expect(await balance(me, a)).toBe(5000);
  });
  it('validates amounts, categories, ownership and secrets', async () => {
    const a = await account(me, 'V');
    expect((await me.post('/finance/transactions', expense(a, 0))).status).toBe(400);
    expect((await me.post('/finance/transactions', expense(a, 10.5))).status).toBe(400);
    expect((await me.post('/finance/transactions', expense(a, 100, { categoryId: cat('income', 'salary') }))).status).toBe(400);
    const [other] = await setup('other@example.com');
    expect((await other.post('/finance/transactions', expense(a, 100))).status).toBe(404);
    expect((await me.post('/finance/accounts', { name: 'Card 4111 1111 1111 1111', type: 'debit_card' })).status).toBe(400);
    expect(['CVV 123', 'upi pin: 4321', 'password hunter2234'].every(looksSecret)).toBe(true);
    expect(['HDFC ending 1234', 'Pine Labs 2024', 'Order 1234567890123'].some(looksSecret)).toBe(false);
  });
  it('warns about a likely duplicate, and lets you confirm', async () => {
    const a = await account(me, 'Dup', 10000);
    await me.post('/finance/transactions', expense(a, 777, { merchant: 'Cafe' }));
    const again = await me.post('/finance/transactions', expense(a, 777, { title: 'Coffee', merchant: 'CAFE' }));
    expect(again.body.error.code).toBe('POSSIBLE_DUPLICATE');
    expect((await me.post('/finance/transactions', expense(a, 777, { merchant: 'Cafe', allowDuplicate: true }))).status).toBe(201);
  });
  it('shifts the balance with the opening balance and protects accounts in use', async () => {
    const a = await account(me, 'Open', 1000);
    await me.post('/finance/transactions', expense(a, 300, { title: 'Bus' }));
    await me.patch(`/finance/accounts/${a.id}`, { openingBalance: 2000 });
    expect(await balance(me, a)).toBe(1700);
    expect((await me.del(`/finance/accounts/${a.id}`)).status).toBe(409);
    expect((await me.del(`/categories/${cat('expense', 'food')}`)).status).toBe(409);
    await me.patch(`/finance/accounts/${a.id}`, { status: 'closed' });
    expect((await me.post('/finance/transactions', expense(a, 100, { title: 'Late' }))).status).toBe(400);
  });
});
describe('budgets', () => {
  it('matches the brief: 12,000 budget, 8,500 spent, 3,500 left; alerts once at each level', async () => {
    const [u, c] = await setup('budget@example.com');
    const a = await account(u, 'Bank', 5000000);
    const sub = (await u.post('/categories', { kind: 'expense', name: 'Street food', parentId: c('expense', 'food') })).body;
    await u.put(`/finance/budgets/${month}`, { overall: 1200000, limits: [{ categoryId: c('expense', 'food'), amount: 300000 }] });
    const spend = (amount, title, categoryId) => u.post('/finance/transactions', { type: 'expense', title, amount, date: today, accountId: a.id, categoryId });
    await spend(600000, 'Phone', c('expense', 'shopping'));
    await spend(250000, 'Chaat', sub.id);
    const b = (await u.get(`/finance/budgets/${month}`)).body;
    expect(b.overall).toEqual({ limit: 1200000, spent: 850000, remaining: 350000, percent: 71 });
    expect(b.categories[0]).toMatchObject({ name: 'Food', spent: 250000, remaining: 50000, percent: 83 });
    const alerts = async () => (await u.get('/notifications')).body.items.map((n) => n.title);
    expect(await alerts()).toEqual(['Food is 83% used']);
    await spend(10000, 'Tea', c('expense', 'food'));
    expect(await alerts()).toHaveLength(1);
    await spend(100000, 'Dinner', c('expense', 'food'));
    expect((await alerts()).sort()).toEqual(['Food is 83% used', 'Food is over its limit', 'Monthly budget is 80% used']);
    const next = addMonths(month, 1);
    expect((await u.post(`/finance/budgets/${next}/copy`)).body.overall).toMatchObject({ limit: 1200000, spent: 0 });
    expect((await u.post(`/finance/budgets/${next}/copy`)).status).toBe(409);
  });
});
describe('recurring', () => {
  const monthly = { freq: 'monthly' };
  it('posts automatic entries once, without back-filling, even in parallel, and never re-creates a deleted one', async () => {
    const [u, c] = await setup('auto@example.com');
    const a = await account(u, 'Bank', 1000000);
    const { postDue } = await import('../../src/modules/finance/service.js');
    const r = await u.post('/finance/recurring', { type: 'expense', title: 'Internet', amount: 50000, accountId: a.id, categoryId: c('expense', 'bills'), date: addDays(today, -70), recurrence: { freq: 'daily' }, autoPost: true });
    expect(r.status).toBe(201);
    const counts = await Promise.all([postDue(u.user), postDue(u.user)]);
    expect(counts.reduce((x, y) => x + y)).toBe(1);
    expect(await balance(u, a)).toBe(950000);
    const [t] = (await u.get('/finance/transactions')).body.items;
    await u.del(`/finance/transactions/${t.id}`);
    await postDue(u.user);
    expect(await balance(u, a)).toBe(1000000);
    expect(await postDue(u.user, new Date(Date.now() + 2 * 86_400_000))).toBe(2);
  });
  it('shows bills in the calendar and upcoming list until recorded', async () => {
    const [u, c] = await setup('bills@example.com');
    const a = await account(u, 'Bank', 1000000);
    const due = addDays(today, 3);
    const r = (await u.post('/finance/recurring', { type: 'expense', title: 'Rent', amount: 100000, accountId: a.id, categoryId: c('expense', 'bills'), date: due, recurrence: monthly })).body;
    expect((await u.get(`/calendar?from=${due}&to=${due}`)).body.map((e) => [e.title, e.module])).toEqual([['Pay Rent', 'finance']]);
    expect((await u.get('/finance/overview')).body.upcoming.map((x) => x.date)).toContain(due);
    expect((await u.post(`/finance/recurring/${r.id}/post`, { date: due, amount: 110000 })).status).toBe(201);
    expect((await u.post(`/finance/recurring/${r.id}/post`, { date: due })).body.error.code).toBe('ALREADY_POSTED');
    expect((await u.post(`/finance/recurring/${r.id}/post`, { date: addDays(due, 1) })).status).toBe(400);
    expect(await balance(u, a)).toBe(890000);
    expect((await u.get('/finance/overview')).body.upcoming.map((x) => x.date)).not.toContain(due);
    expect((await u.get(`/calendar?from=${due}&to=${due}`)).body[0].status).toBe('completed');
  });
});
describe('savings and reports', () => {
  it('tracks contributions once and never goes below zero', async () => {
    const g = (await me.post('/finance/goals', { name: 'Laptop', targetAmount: 100000 })).body;
    const add = (id, amount, kind = 'add') => me.post(`/finance/goals/${g.id}/contributions`, { id, amount, kind, date: today });
    await Promise.all([add('contrib-1', 40000), add('contrib-1', 40000)]);
    expect((await add('contrib-2', 50000, 'withdraw')).status).toBe(400);
    const after = (await add('contrib-3', 10000, 'withdraw')).body;
    expect([after.savedAmount, after.contributions.length]).toEqual([30000, 2]);
  });
  it('compares with the previous period and excludes transfers', async () => {
    const { report } = await import('../../src/modules/finance/service.js');
    const [u, c] = await setup('report@example.com');
    const a = await account(u, 'A', 0); const b = await account(u, 'B', 0);
    const add = (type, amount, date, key, extra = {}) => u.post('/finance/transactions', { type, title: `${type}${date}`, amount, date, accountId: a.id, ...(key && { categoryId: c(type, key) }), ...extra });
    await add('income', 100000, '2026-02-01', 'salary'); await add('expense', 30000, '2026-02-10', 'food'); await add('expense', 10000, '2026-02-11', 'fuel'); await add('expense', 20000, '2026-01-20', 'food');
    await add('transfer', 99999, '2026-02-12', null, { toAccountId: b.id });
    const r = await report(u.user, '2026-02-01', '2026-02-28');
    expect(r).toMatchObject({ income: 100000, expenses: 40000, net: 60000, savingsRate: 60, previous: { expenses: 20000 }, months: [{ month: '2026-02', income: 100000, expenses: 40000 }] });
    expect(r.categories.map((x) => [x.name, x.percent, x.previous])).toEqual([['Food', 75, 20000], ['Fuel', 25, 0]]);
  });
});
