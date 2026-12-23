import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, monthOf, startOfWeek, todayKey } from '../../src/shared/dates.js';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
const today = todayKey('Asia/Kolkata');
let me; let account; let groceries;
const balance = async () => (await me.get(`/finance/accounts/${account.id}`)).body.currentBalance;
const spent = async () => (await me.get('/finance/transactions?type=expense')).body.total;
beforeAll(async () => {
  me = await signIn(ctx);
  account = (await me.post('/finance/accounts', { name: 'Bank', type: 'savings', openingBalance: 1000000 })).body;
  groceries = (await me.get('/categories')).body.find((c) => c.key === 'groceries').id;
});

describe('shopping', () => {
  it('adding to a wishlist or buying never creates an expense on its own', async () => {
    const w = (await me.post('/shopping', { name: 'Headphones', list: 'wishlist', estimatedPrice: 499900 })).body;
    await me.patch(`/shopping/${w.id}`, { list: 'household' });
    const b = await me.post(`/shopping/${w.id}/purchase`, { actualPrice: 450000 });
    expect(b.body).toMatchObject({ status: 'purchased', purchaseDate: today, actualPrice: 450000, transactionId: null });
    expect([await spent(), await balance()]).toEqual([0, 1000000]);
  });
  it('turns a purchase into one linked expense on request, even when clicked twice', async () => {
    const i = (await me.post('/shopping', { name: 'Rice', estimatedPrice: 40000 })).body;
    const expense = { accountId: account.id, categoryId: groceries, paymentMethod: 'upi' };
    expect((await me.post(`/shopping/${i.id}/purchase`, { expense })).body.error.details[0].field).toBe('actualPrice');
    expect((await me.get(`/shopping/${i.id}`)).body.status).toBe('needed');
    const twice = await Promise.all([1, 2].map(() => me.post(`/shopping/${i.id}/purchase`, { actualPrice: 42500, expense: { ...expense, allowDuplicate: true } })));
    expect(new Set(twice.map((r) => r.body.transactionId)).size).toBe(1); expect([await spent(), await balance()]).toEqual([1, 957500]);
    expect((await me.post(`/shopping/${i.id}/purchase`, { actualPrice: 1 })).body.error.code).toBe('LINKED');
    await me.del(`/finance/transactions/${twice[0].body.transactionId}`);
    expect((await me.get('/shopping?status=purchased')).body.find((x) => x.id === i.id).transactionId).toBeNull();
    expect((await me.post(`/shopping/${i.id}/purchase`, { expense })).body.transactionId).toBeTruthy(); expect(await balance()).toBe(957500);
    await me.post(`/shopping/${i.id}/undo`, { removeExpense: true }); expect(await balance()).toBe(1000000);
    expect((await me.get(`/shopping/${i.id}`)).body).toMatchObject({ status: 'needed', actualPrice: null });
  });
  it('fills the grocery list from planned meals without repeating items', async () => {
    const r = (await me.post('/food/recipes', { name: 'Dal', servings: 2, ingredients: [{ name: 'Lentils', quantity: 200, unit: 'g' }, { name: 'Salt', quantity: null }] })).body;
    await me.post('/food/pantry', { name: 'Salt' });
    const range = { from: startOfWeek(today), to: addDays(startOfWeek(today), 6) };
    await me.post('/food/meals', { date: today, meal: 'dinner', recipeId: r.id, servings: 4 });
    expect((await me.post('/shopping/from-meals', range)).body).toEqual({ added: 1, alreadyListed: 0 });
    await me.post('/food/meals', { date: today, meal: 'lunch', recipeId: r.id, servings: 2 });
    expect((await me.post('/shopping/from-meals', range)).body).toEqual({ added: 0, alreadyListed: 1 });
    expect((await me.get('/shopping?list=grocery&status=needed')).body.filter((i) => i.name === 'Lentils')).toEqual([expect.objectContaining({ quantity: 600, unit: 'g' })]);
  });
  it('is private and validated', async () => {
    const other = await signIn(ctx, 'o@example.com'); const [i] = (await me.get('/shopping')).body;
    expect((await other.post(`/shopping/${i.id}/purchase`, {})).status).toBe(404); expect((await other.get('/shopping')).body).toEqual([]);
    expect((await me.post('/shopping', { name: '', list: 'cars' })).status).toBe(400); expect((await me.post('/shopping', { name: 'x', url: 'javascript:alert(1)' })).status).toBe(400);
  });
});
describe('reports', () => {
  it('counts real task results, including tasks deleted later, and leaves out the future', async () => {
    const u = await signIn(ctx, 'r@example.com'); const day = (n) => addDays(today, n);
    const empty = (await u.get(`/reports?from=${day(-6)}&to=${day(5)}`)).body;
    expect(empty.tasks).toMatchObject({ total: 0, percent: null }); expect(empty.tasks.daily).toHaveLength(7); expect(empty.habits).toEqual([]);
    const add = async (title, n, status) => { const t = (await u.post('/tasks', { title, date: day(n), category: 'Work' })).body; if (status) await u.put(`/tasks/${t.taskId}/status`, { date: day(n), status }); return t; };
    await add('a', -1, 'completed'); await add('b', -1); await add('c', -1, 'skipped'); await add('future', 3);
    const gone = await add('d', -2, 'completed'); await u.del(`/tasks/${gone.taskId}`);
    const { tasks } = (await u.get(`/reports?from=${day(-6)}&to=${day(5)}`)).body;
    expect(tasks).toMatchObject({ total: 3, completed: 2, skipped: 1, percent: 67 });
    expect(tasks.daily.find((d) => d.date === day(-1))).toMatchObject({ total: 2, completed: 1, skipped: 1, percent: 50 });
    expect(tasks.weekly.reduce((s, w) => s + w.total, 0)).toBe(3); expect(tasks.monthly.reduce((s, w) => s + w.completed, 0)).toBe(2);
    expect((await u.get(`/reports?from=${day(0)}&to=${day(-1)}`)).status).toBe(400);
  });
  it('covers habits, career, food and finance', async () => {
    const h = (await me.post('/habits', { name: 'Read', frequency: 'daily', target: 1, startDate: today })).body; await me.put(`/habits/${h.id}/log`, { date: today, count: 1 });
    await me.post('/career/interviews', { company: 'Acme', date: today, result: 'passed' });
    const range = `from=${monthOf(today)}-01&to=${today}`; const r = (await me.get(`/reports?${range}`)).body;
    expect(r.habits[0]).toMatchObject({ name: 'Read', done: 1, percent: 100 }); expect(r.career.interviews).toEqual({ total: 1, byResult: { passed: 1 } }); expect(r.food).toMatchObject({ meals: 2, daysPlanned: 1 });
    expect((await me.get(`/finance/reports?${range}`)).body).toMatchObject({ income: 0, savingsRate: null });
  });
  it('exports CSV that is safe to open in a spreadsheet', async () => {
    await me.post('/finance/transactions', { type: 'expense', title: '=HYPERLINK("http://x")', merchant: 'A, "B"', amount: 12345, date: today, accountId: account.id, categoryId: groceries });
    const r = await me.get(`/reports/export/finance?from=${today}&to=${today}`);
    expect(r.headers['content-type']).toMatch(/text\/csv/); expect(r.headers['content-disposition']).toContain(`finance-${today}-to-${today}.csv`);
    expect(r.text).toContain(`"'=HYPERLINK(""http://x"")",123.45,Bank,,Groceries,"A, ""B"""`);
    for (const s of ['tasks', 'habits', 'career', 'food']) { const x = await me.get(`/reports/export/${s}?from=${today}&to=${today}`); expect(x.status, s).toBe(200); expect(x.text.split('\r\n').length).toBeGreaterThan(2); }
    expect((await me.get(`/reports/export/users?from=${today}&to=${today}`)).status).toBe(400);
  });
});
