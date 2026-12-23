import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { todayKey } from '../../src/shared/dates.js';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
const date = todayKey('Asia/Kolkata');
let owner; let other;
beforeAll(async () => { owner = await signIn(ctx, 'owner@example.com'); other = await signIn(ctx, 'other@example.com'); });

// One of everything a person can create, with a harmless change to try from another account.
const RECORDS = [
  ['/career/applications', { company: 'A', title: 'Dev' }], ['/career/interviews', { company: 'A', date }], ['/career/assessments', { company: 'A', name: 'T', deadline: date }],
  ['/beauty/products', { name: 'P' }], ['/food/recipes', { name: 'R', servings: 2 }], ['/food/pantry', { name: 'Salt' }], ['/food/meals', { date, meal: 'lunch', title: 'M' }],
  ['/wardrobe/items', { name: 'Shirt', category: 'shirt' }], ['/habits', { name: 'H', frequency: 'daily', target: 1, startDate: date }], ['/notes', { title: 'N', body: 'b', kind: 'note' }],
  ['/finance/accounts', { name: 'Bank', type: 'savings', openingBalance: 100000 }], ['/finance/goals', { name: 'G', targetAmount: 1000 }], ['/shopping', { name: 'Rice' }], ['/categories', { kind: 'expense', name: 'Mine' }],
];
describe('access control', () => {
  it('needs a sign-in for every module', async () => {
    const { modules } = await import('../../src/app/modules.js');
    for (const m of modules.filter((x) => x.router)) for (const method of ['get', 'post', 'patch', 'delete']) {
      const res = await request(ctx.app)[method](`/api${m.path}/000000000000000000000000`).set('X-Requested-With', 'mlo');
      expect(res.status, `${method} ${m.path}`).toBe(401);
    }
  });
  it.each(RECORDS)("keeps %s out of another account's reach", async (url, body) => {
    const made = await owner.post(url, body);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const { id } = made.body;
    expect((await other.get(`${url}/${id}`)).status).toBe(404);
    expect((await other.patch(`${url}/${id}`, body)).status).toBe(404);
    expect((await other.del(`${url}/${id}`)).status).toBe(404);
    const list = (await other.get(url)).body;
    expect(JSON.stringify(list)).not.toContain(id);
    expect((await owner.get(`${url}/${id}`)).status).toBe(200);
  });
  it("won't move money through someone else's account", async () => {
    const [account] = (await owner.get('/finance/accounts')).body;
    const category = (await other.get('/categories')).body.find((c) => c.kind === 'expense').id;
    const body = { type: 'expense', title: 'x', amount: 100, date, accountId: account.id, categoryId: category };
    expect((await other.post('/finance/transactions', body)).status).toBeGreaterThanOrEqual(400);
    const item = (await other.post('/shopping', { name: 'x' })).body;
    expect((await other.post(`/shopping/${item.id}/purchase`, { actualPrice: 100, expense: { accountId: account.id, categoryId: category } })).status).toBeGreaterThanOrEqual(400);
    expect((await other.get(`/shopping/${item.id}`)).body.status).toBe('needed');
    expect((await owner.get(`/finance/accounts/${account.id}`)).body.currentBalance).toBe(100000);
  });
  it('sends protective headers and gives nothing away in errors', async () => {
    const res = await owner.get('/habits');
    expect(res.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' });
    expect(res.headers['content-security-policy']).toContain("default-src 'self'"); expect(res.headers['x-powered-by']).toBeUndefined();
    const bad = await request(ctx.app).post('/api/auth/login').set('X-Requested-With', 'mlo').set('Content-Type', 'application/json').send('{"email":');
    expect(bad.status).toBe(400); expect(JSON.stringify(bad.body)).not.toMatch(/node_modules|at /);
  });
});
