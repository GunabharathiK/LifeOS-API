import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, startOfWeek, todayKey } from '../../src/shared/dates.js';
import { habitStats, dayState } from '../../src/modules/habits/stats.js';
import { mergeIngredients, scale } from '../../src/modules/food/grocery.js';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
const today = todayKey('Asia/Kolkata');
const tomorrow = addDays(today, 1);
let me;
beforeAll(async () => { me = await signIn(ctx); });
const tasks = async (from, to = from, module = '') => (await me.get(`/tasks?from=${from}&to=${to}${module && `&module=${module}`}`)).body;

describe('beauty and night routines', () => {
  it('creates starters on request only, once, with reminders', async () => {
    expect((await me.get('/routines?module=beauty')).body).toEqual([]);
    expect((await me.post('/routines/starters', { module: 'beauty' })).status).toBe(201);
    expect((await me.post('/routines/starters', { module: 'beauty' })).status).toBe(409);
    const list = await tasks(tomorrow, tomorrow, 'beauty');
    const morning = list.find((t) => t.title === 'Morning skincare');
    expect([morning.checklist.map((c) => c.title), morning.reminders, morning.recurring]).toEqual([['Face wash', 'Moisturizer', 'Sunscreen'], [0], true]);
  });
  it('schedule edits keep earlier completions; pausing removes the entry', async () => {
    const r = (await me.post('/routines', { module: 'beauty', name: 'Body care', date: today, startTime: '19:00', recurrence: { freq: 'daily' } })).body;
    const [t] = (await tasks(today, today, 'beauty')).filter((x) => x.title === 'Body care');
    await me.put(`/tasks/${t.taskId}/status`, { date: today, status: 'completed' });
    await me.patch(`/routines/${r.id}`, { startTime: '20:00' });
    expect((await tasks(today, tomorrow, 'beauty')).filter((x) => x.title === 'Body care').map((x) => [x.status, x.startTime])).toEqual([['completed', '19:00'], ['pending', '20:00']]);
    await me.patch(`/routines/${r.id}`, { active: false });
    expect((await tasks(tomorrow, tomorrow, 'beauty')).some((x) => x.title === 'Body care')).toBe(false);
  });
  it('gives each time of the day its own entry, without inventing missed days', async () => {
    const start = addDays(today, -4);
    const body = { module: 'beauty', name: 'Face wash', date: start, startTime: '07:30', recurrence: { freq: 'daily', interval: 2 }, reminders: [0] };
    const list = async (from, to = from) => (await tasks(from, to, 'beauty')).filter((x) => x.title === 'Face wash');
    const r = (await me.post('/routines', body)).body;
    expect((await me.patch(`/routines/${r.id}`, { extraTimes: ['07:30'] })).status).toBe(400);
    expect((await me.post('/routines', { ...body, startTime: null, extraTimes: ['21:00'] })).status).toBe(400);
    expect((await me.patch(`/routines/${r.id}`, { extraTimes: ['21:30'] })).status).toBe(200);
    expect((await list(start, addDays(today, 2))).map((x) => [x.date, x.startTime])).toEqual([[start, '07:30'], [addDays(today, -2), '07:30'], [today, '07:30'], [today, '21:30'], [addDays(today, 2), '07:30'], [addDays(today, 2), '21:30']]);
    const [morning] = await list(today);
    await me.put(`/tasks/${morning.taskId}/status`, { date: today, status: 'completed' });
    await me.patch(`/routines/${r.id}`, { notes: 'Gentle' });
    expect((await list(today)).map((x) => x.status)).toEqual(['completed', 'pending']);
    expect((await list(start, addDays(today, -1))).length).toBe(2);
    await me.patch(`/routines/${r.id}`, { extraTimes: [] });
    expect((await list(addDays(today, 2))).map((x) => x.startTime)).toEqual(['07:30']);
    await me.del(`/routines/${r.id}`);
  });
  it('reminds about product expiry until finished', async () => {
    const p = (await me.post('/beauty/products', { name: 'Vitamin C serum', expiryDate: addDays(today, 20), price: 59900 })).body;
    const at = addDays(today, 20);
    expect((await tasks(at, at, 'beauty')).some((t) => t.title === 'Vitamin C serum expires')).toBe(true);
    await me.patch(`/beauty/products/${p.id}`, { finished: true });
    expect((await tasks(at, at, 'beauty')).some((t) => t.title.includes('expires'))).toBe(false);
  });
});
describe('wardrobe', () => {
  it("plans outfits, warns about repeats, and ticks tonight's step", async () => {
    await me.post('/routines/starters', { module: 'night' });
    const shirt = (await me.post('/wardrobe/items', { name: 'White shirt', category: 'shirt', color: 'White' })).body;
    expect((await me.post('/wardrobe/outfits', { name: 'Empty' })).status).toBe(400);
    const outfit = (await me.post('/wardrobe/outfits', { name: 'Interview look', itemIds: [shirt.id], occasion: 'interview' })).body;
    expect((await me.put(`/wardrobe/plans/${tomorrow}`, { outfitId: outfit.id })).status).toBe(200);
    const step = async () => (await tasks(today, today, 'night'))[0].checklist.find((c) => c.link === '/outfits').done;
    expect(await step()).toBe(true);
    const repeat = await me.put(`/wardrobe/plans/${addDays(today, 3)}`, { outfitId: outfit.id });
    expect(repeat.body.error.code).toBe('OUTFIT_REPEAT');
    expect((await me.put(`/wardrobe/plans/${addDays(today, 3)}`, { outfitId: outfit.id, allowRepeat: true })).status).toBe(200);
    expect((await me.get('/dashboard')).body.wardrobe.tomorrow).toMatchObject({ name: 'Interview look', items: [{ name: 'White shirt' }] });
    expect((await me.put(`/wardrobe/plans/${tomorrow}/worn`, { worn: true })).status).toBe(400);
    await me.del(`/wardrobe/plans/${tomorrow}`);
    expect(await step()).toBe(false);
  });
});
describe('food', () => {
  it('scales and merges ingredients', () => {
    const r = { servings: 2, ingredients: [{ name: 'Rice', quantity: 300, unit: 'g' }, { name: 'Salt', quantity: null, unit: '' }] };
    expect(scale(r, 5)[0].quantity).toBe(750);
    expect(mergeIngredients([...scale(r, 5), { name: 'rice', quantity: 0.5, unit: 'kg' }, { name: 'Milk', quantity: 200, unit: 'ml' }, { name: 'Salt', quantity: null, unit: '' }]))
      .toEqual([{ name: 'Milk', unit: 'ml', quantity: 200 }, { name: 'Rice', unit: 'kg', quantity: 1.25 }, { name: 'Salt', unit: '', quantity: null }]);
  });
  it('plans meals, copies a week once, and builds the grocery list', async () => {
    const week = startOfWeek(addDays(today, 14));
    const recipe = (await me.post('/food/recipes', { name: 'Dal', servings: 2, ingredients: [{ name: 'Lentils', quantity: 200, unit: 'g' }, { name: 'Turmeric' }] })).body;
    await me.post('/food/meals', { date: addDays(week, -7), meal: 'dinner', recipeId: recipe.id, servings: 4, cookAt: '18:30', prep: [{ title: 'Soak lentils' }] });
    await me.post('/food/meals', { date: addDays(week, -6), meal: 'lunch', title: 'Sandwich' });
    expect((await me.post('/food/meals', { date: week, meal: 'lunch' })).status).toBe(400);
    expect((await me.post('/food/meals/repeat', { week })).body).toHaveLength(2);
    expect((await me.post('/food/meals/repeat', { week })).body).toHaveLength(0);
    const [cook] = await tasks(week, week, 'food');
    expect([cook.title, cook.startTime, cook.checklist[0].title]).toEqual(['Cook Dal', '18:30', 'Soak lentils']);
    await me.post('/food/pantry', { name: 'turmeric' });
    expect((await me.get(`/food/grocery?from=${week}&to=${addDays(week, 6)}`)).body).toEqual([{ name: 'Lentils', unit: 'g', quantity: 400, inPantry: false }, { name: 'Turmeric', unit: '', quantity: null, inPantry: true }]);
  });
});
describe('habits', () => {
  const log = (...done) => new Map(done.map((d) => [d, { status: 'done', count: 1 }]));
  const habit = { frequency: 'daily', weekdays: [], target: 1, startDate: '2031-01-01' };
  it('never treats a skip as done, and an unfinished today does not break a streak', () => {
    const logs = log('2031-01-01', '2031-01-02', '2031-01-04', '2031-01-05');
    logs.set('2031-01-03', { status: 'skipped', count: 0 });
    expect(habitStats(habit, logs, '2031-01-06')).toMatchObject({ streak: 2, best: 2, missed: 0, week: { done: 4, due: 5, percent: 80 } });
    expect(dayState(habit, logs.get('2031-01-03'), '2031-01-03', '2031-01-06')).toBe('skipped');
    expect(habitStats(habit, logs, '2031-01-08')).toMatchObject({ streak: 0, missed: 2 });
  });
  it('counts partial progress and weekday-only habits correctly', () => {
    expect(habitStats({ ...habit, target: 3 }, log('2031-01-01'), '2031-01-01').streak).toBe(0);
    expect(habitStats({ ...habit, weekdays: [1] }, log('2031-01-06', '2031-01-13'), '2031-01-15')).toMatchObject({ streak: 2, missed: 0 }); // Mondays
  });
  it('tracks weekly targets in weeks', () => {
    const weekly = { ...habit, frequency: 'weekly', target: 2, startDate: '2031-01-06' };
    expect(habitStats(weekly, log('2031-01-06', '2031-01-08', '2031-01-13', '2031-01-14', '2031-01-20'), '2031-01-21')).toMatchObject({ unit: 'week', streak: 2, week: { done: 1, due: 2 } });
  });
  it('stays in step with the planner in both directions', async () => {
    const h = (await me.post('/habits', { name: 'Drink water', target: 3, startDate: addDays(today, -2), reminderTime: '10:00' })).body;
    const task = async () => (await tasks(today, today, 'habits')).find((t) => t.title === 'Drink water');
    expect((await me.put(`/habits/${h.id}/log`, { date: today, count: 1 })).body.today).toMatchObject({ state: 'open', count: 1 });
    expect((await task()).status).toBe('pending');
    await me.put(`/habits/${h.id}/log`, { date: today, count: 3 });
    expect((await task()).status).toBe('completed');
    await me.put(`/tasks/${(await task()).taskId}/status`, { date: today, status: 'skipped' });
    expect((await me.get('/habits/overview')).body.find((x) => x.id === h.id).today).toMatchObject({ state: 'skipped', count: 0 });
    expect((await me.put(`/habits/${h.id}/log`, { date: tomorrow, count: 1 })).status).toBe(400);
  });
});
