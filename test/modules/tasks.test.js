import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayKey } from '../../src/shared/dates.js';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
let me;
beforeAll(async () => { me = await signIn(ctx); });
const range = async (from, to, extra = '') => (await me.get(`/tasks?from=${from}&to=${to}${extra}`)).body;
const daily = (title, date) => me.post('/tasks', { title, date, startTime: '08:00', recurrence: { freq: 'daily' } }).then((r) => r.body);

describe('one-off tasks', () => {
  it('creates, completes, undoes, reschedules and deletes', async () => {
    const t = (await me.post('/tasks', { title: 'Buy milk', date: '2031-01-05', category: 'Errands' })).body;
    expect(t).toMatchObject({ status: 'pending', recurring: false, module: 'planner' });
    const done = (await me.put(`/tasks/${t.taskId}/status`, { date: '2031-01-05', status: 'completed' })).body;
    expect(done.status).toBe('completed');
    expect(done.completedAt).toBeTruthy();
    await me.put(`/tasks/${t.taskId}/status`, { date: '2031-01-05', status: 'pending' });
    await me.patch(`/tasks/${t.taskId}`, { date: '2031-01-08' });
    expect((await range('2031-01-01', '2031-01-31')).map((x) => [x.scheduledDate, x.status])).toEqual([['2031-01-08', 'pending']]);
    expect((await me.del(`/tasks/${t.taskId}`)).status).toBe(204);
    expect(await range('2031-01-01', '2031-01-31')).toEqual([]);
  });
  it('validates input', async () => {
    const bad = await me.post('/tasks', { title: ' ', date: '2031-02-30', startTime: '25:00' });
    expect(bad.body.error.details.map((d) => d.field).sort()).toEqual(['date', 'startTime', 'title']);
    expect((await me.post('/tasks', { title: 'x', date: '2031-01-01', startTime: '10:00', endTime: '09:00' })).status).toBe(400);
    expect((await me.post('/tasks', { title: 'x', date: '2031-01-01', recurrence: { freq: 'dates' } })).status).toBe(400);
  });
  it('lists overdue one-offs, but treats missed repeats as history', async () => {
    const today = todayKey('Asia/Kolkata');
    await me.post('/tasks', { title: 'Late', date: addDays(today, -3) });
    const r = await daily('Habitual', addDays(today, -3));
    const overdue = (await me.get('/tasks/overdue')).body;
    expect(overdue.some((t) => t.title === 'Late')).toBe(true);
    expect(overdue.some((t) => t.title === 'Habitual' && t.scheduledDate < today)).toBe(false);
    expect((await range(addDays(today, -2), addDays(today, -2)))[0]).toMatchObject({ title: 'Habitual', missed: true });
    await me.del(`/tasks/${r.taskId}`);
  });
  it('searches and filters', async () => {
    await me.post('/tasks', { title: 'Pay (rent)', date: '2031-06-01', category: 'Home' });
    await me.post('/tasks', { title: 'Study', date: '2031-06-01', category: 'Learning' });
    expect(await range('2031-06-01', '2031-06-30', '&category=Home')).toHaveLength(1);
    expect(await range('2031-06-01', '2031-06-30', '&q=(rent')).toHaveLength(1);
  });
});

describe('recurring edits', () => {
  it('this occurrence only', async () => {
    const t = await daily('Walk', '2031-02-01');
    await me.patch(`/tasks/${t.taskId}?scope=this&date=2031-02-02`, { title: 'Long walk', date: '2031-02-10', startTime: '18:00' });
    const list = await range('2031-02-01', '2031-02-03');
    expect(list.map((x) => x.scheduledDate)).toEqual(['2031-02-01', '2031-02-03']);
    const tenth = await range('2031-02-10', '2031-02-10');
    expect(tenth.map((x) => [x.title, x.startTime])).toEqual([['Walk', '08:00'], ['Long walk', '18:00']]);
    await me.del(`/tasks/${t.taskId}`);
  });
  it('this and future splits the series and keeps history', async () => {
    const t = await daily('Read', '2031-03-01');
    await me.put(`/tasks/${t.taskId}/status`, { date: '2031-03-02', status: 'completed' });
    const next = (await me.patch(`/tasks/${t.taskId}?scope=future&date=2031-03-04`, { title: 'Read 20 pages', startTime: '21:00' })).body;
    expect(next.taskId).not.toBe(t.taskId);
    const list = await range('2031-03-01', '2031-03-05');
    expect(list.map((x) => [x.scheduledDate, x.title, x.status])).toEqual([
      ['2031-03-01', 'Read', 'pending'], ['2031-03-02', 'Read', 'completed'], ['2031-03-03', 'Read', 'pending'],
      ['2031-03-04', 'Read 20 pages', 'pending'], ['2031-03-05', 'Read 20 pages', 'pending'],
    ]);
    await me.del(`/tasks/${t.taskId}`); await me.del(`/tasks/${next.taskId}`);
  });
  it('entire series keeps completed snapshots, even on dates the new rule drops', async () => {
    const t = await daily('Yoga', '2031-04-01'); // Tuesday
    await me.put(`/tasks/${t.taskId}/status`, { date: '2031-04-02', status: 'completed' });
    await me.patch(`/tasks/${t.taskId}?scope=all`, { title: 'Pilates', recurrence: { freq: 'weekly', weekdays: [1] } });
    expect((await range('2031-04-01', '2031-04-08')).map((x) => [x.scheduledDate, x.title, x.status]))
      .toEqual([['2031-04-02', 'Yoga', 'completed'], ['2031-04-07', 'Pilates', 'pending']]);
    await me.del(`/tasks/${t.taskId}`);
  });
  it('deletes one, future, or all', async () => {
    const t = await daily('Stretch', '2031-05-01');
    await me.del(`/tasks/${t.taskId}?scope=this&date=2031-05-02`);
    await me.del(`/tasks/${t.taskId}?scope=future&date=2031-05-04`);
    expect((await range('2031-05-01', '2031-05-10')).map((x) => x.scheduledDate)).toEqual(['2031-05-01', '2031-05-03']);
    await me.del(`/tasks/${t.taskId}?scope=all`);
    expect(await range('2031-05-01', '2031-05-10')).toEqual([]);
  });
  it('refuses to complete a date the series does not have', async () => {
    const t = (await me.post('/tasks', { title: 'Mondays', date: '2031-07-07', recurrence: { freq: 'weekly', weekdays: [1] } })).body;
    expect((await me.put(`/tasks/${t.taskId}/status`, { date: '2031-07-08', status: 'completed' })).status).toBe(404);
    await me.del(`/tasks/${t.taskId}`);
  });
});

describe('checklists', () => {
  it('completes the task when every item is done, and reopens it', async () => {
    const t = (await me.post('/tasks', { title: 'Pack', date: '2031-08-01', checklist: [{ title: 'Shoes' }, { title: 'Bag' }] })).body;
    const tick = (i, done) => me.put(`/tasks/${t.taskId}/checklist`, { date: '2031-08-01', itemId: t.checklist[i].id, done }).then((r) => r.body);
    expect((await tick(0, true)).status).toBe('pending');
    expect((await tick(1, true)).status).toBe('completed');
    const back = await tick(0, false);
    expect([back.status, back.checklist.map((c) => c.done)]).toEqual(['pending', [false, true]]);
  });
});

describe('module links', () => {
  it('keeps exactly one entry per record, even when synced in parallel', async () => {
    const { syncLinked } = await import('../../src/modules/tasks/service.js');
    const src = { module: 'career', recordId: 'abc123' };
    await Promise.all([1, 2, 3].map(() => syncLinked(me.user.id, src, { title: 'Interview', date: '2031-09-01' })));
    await syncLinked(me.user.id, src, { title: 'Interview moved', date: '2031-09-03' });
    const list = (await me.get('/calendar?from=2031-09-01&to=2031-09-30')).body;
    expect(list.map((x) => [x.title, x.scheduledDate])).toEqual([['Interview moved', '2031-09-03']]);
    const edit = await me.patch(`/tasks/${list[0].taskId}`, { title: 'Hijack' });
    expect(edit.body.error.code).toBe('MANAGED_BY_MODULE');
    await syncLinked(me.user.id, src, null);
    expect((await me.get('/calendar?from=2031-09-01&to=2031-09-30')).body).toEqual([]);
  });
  it('hides tasks from other users', async () => {
    const other = await signIn(ctx, 'other@example.com');
    const t = (await me.post('/tasks', { title: 'Mine', date: '2031-10-01' })).body;
    expect((await other.patch(`/tasks/${t.taskId}`, { title: 'x' })).status).toBe(404);
    expect((await other.get('/tasks?from=2031-10-01&to=2031-10-02')).body).toEqual([]);
  });
});
