import { expect, it } from 'vitest';
import { addDays, todayKey } from '../../src/shared/dates.js';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
it('stays quick with two years of history', async () => {
  const me = await signIn(ctx); const today = todayKey('Asia/Kolkata'); const userId = me.user._id;
  const { Task, Occurrence } = await import('../../src/modules/tasks/model.js');
  const { Transaction } = await import('../../src/modules/finance/model.js');
  const account = (await me.post('/finance/accounts', { name: 'Bank', type: 'savings', openingBalance: 0 })).body;
  const base = { userId, category: 'Work', kind: 'task' };
  const start = addDays(today, -730);
  const daily = await Task.insertMany(Array.from({ length: 25 }, (_, i) => ({ ...base, title: `Daily ${i}`, date: start, recurrence: { freq: 'daily', interval: 1 } })));
  await Task.insertMany(Array.from({ length: 3000 }, (_, i) => ({ ...base, title: `Task ${i}`, date: addDays(start, i % 730) })));
  await Occurrence.insertMany(daily.flatMap((t) => Array.from({ length: 700 }, (_, i) => ({ userId, taskId: t._id, date: addDays(start, i), status: 'completed' }))));
  await Transaction.insertMany(Array.from({ length: 5000 }, (_, i) => ({ userId, type: 'expense', title: `Spend ${i}`, amount: 100, date: addDays(start, i % 730), accountId: account.id })));
  const month = `${today.slice(0, 7)}-01`; const times = {};
  for (const url of ['/dashboard', `/calendar?from=${month}&to=${addDays(month, 41)}`, `/reports?from=${addDays(today, -364)}&to=${today}`, `/finance/reports?from=${start}&to=${today}`, '/finance/transactions', '/search?q=Task']) {
    const t = performance.now(); const res = await me.get(url); times[url.split('?')[0]] = Math.round(performance.now() - t);
    expect(res.status, url).toBe(200);
  }
  if (process.env.SHOW_TIMES) process.stderr.write(`${JSON.stringify(times)}\n`);
  expect(Math.max(...Object.values(times))).toBeLessThan(3000);
}, 60_000);
