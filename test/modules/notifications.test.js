import { beforeAll, describe, expect, it, vi } from 'vitest';
import { addDays, instantOf, todayKey } from '../../src/shared/dates.js';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
const TZ = 'Asia/Kolkata';
const tomorrow = addDays(todayKey(TZ), 1);
let me; let svc;
beforeAll(async () => { me = await signIn(ctx); svc = await import('../../src/modules/notifications/service.js'); });
const at = (time, date = tomorrow) => instantOf(date, time, TZ);
const items = async () => (await me.get('/notifications')).body.items;

describe('reminder engine', () => {
  it('fires once at each configured time, and never twice', async () => {
    await me.post('/tasks', { title: 'Sunscreen', date: tomorrow, startTime: '13:00', reminders: [0, 60] });
    expect(await svc.fireDue(me.user, at('11:59'))).toBe(0);
    expect(await svc.fireDue(me.user, at('12:00'))).toBe(1);
    expect(await svc.fireDue(me.user, at('12:00'))).toBe(0);
    const parallel = await Promise.all([1, 2, 3].map(() => svc.fireDue(me.user, at('13:01'))));
    expect(parallel.reduce((a, b) => a + b)).toBe(1);
  });
  it('fires after moving a task later', async () => {
    const t = (await me.post('/tasks', { title: 'Call', date: tomorrow, startTime: '09:00', reminders: [0] })).body;
    expect(await svc.fireDue(me.user, at('09:00'))).toBe(1);
    await me.patch(`/tasks/${t.taskId}`, { startTime: '10:00' });
    expect(await svc.fireDue(me.user, at('10:00'))).toBe(1);
  });
  it('marks catch-up reminders as late and drops very old ones', async () => {
    const day = addDays(tomorrow, 1);
    await me.post('/tasks', { title: 'Pills', date: day, startTime: '08:00', reminders: [0] });
    expect(await svc.fireDue(me.user, at('21:00', day))).toBe(0);
    expect(await svc.fireDue(me.user, at('10:00', day))).toBe(1);
    expect((await items()).find((n) => n.title === 'Pills')).toMatchObject({ late: true });
  });
  it('uses the default time for untimed tasks and skips finished ones', async () => {
    const day = addDays(tomorrow, 3);
    await me.post('/tasks', { title: 'Untimed', date: day, reminders: [0] });
    const t = (await me.post('/tasks', { title: 'Finished', date: day, reminders: [0] })).body;
    await me.put(`/tasks/${t.taskId}/status`, { date: day, status: 'completed' });
    expect(await svc.fireDue(me.user, at('08:59', day))).toBe(0);
    expect(await svc.fireDue(me.user, at('09:00', day))).toBe(1);
  });
  it('does not fire a reminder whose time had passed when the task was created', async () => {
    await me.post('/tasks', { title: 'Too late', date: todayKey(TZ), startTime: '00:00', reminders: [0] });
    await svc.fireDue(me.user, new Date());
    expect((await items()).some((n) => n.title === 'Too late')).toBe(false);
  });
});
describe('actions', () => {
  it('snoozes, wakes once, completes the task and settles other reminders', async () => {
    const [n] = (await items()).filter((x) => x.title === 'Sunscreen');
    await me.post(`/notifications/${n.id}/action`, { action: 'snooze', minutes: 5 });
    expect(await svc.wakeSnoozed(me.user, new Date())).toBe(0);
    const later = new Date(Date.now() + 6 * 60_000);
    const woke = await Promise.all([svc.wakeSnoozed(me.user, later), svc.wakeSnoozed(me.user, later)]);
    expect(woke.sort()).toEqual([0, 1]);
    expect((await me.post(`/notifications/${n.id}/action`, { action: 'complete' })).body.status).toBe('done');
    expect((await me.get(`/tasks?from=${tomorrow}&to=${tomorrow}&q=Sunscreen`)).body[0].status).toBe('completed');
    expect((await items()).filter((x) => x.title === 'Sunscreen').every((x) => x.status === 'done')).toBe(true);
  });
  it('respects muted modules and dismissal', async () => {
    const other = await signIn(ctx, 'mute@example.com');
    await other.patch('/auth/me', { preferences: { notifications: { mutedModules: ['planner'] } } });
    const { getUser } = await import('../../src/modules/auth/service.js');
    expect(await svc.notify(await getUser(other.user.id), { dedupeKey: 'a', title: 'x', module: 'planner' })).toBeNull();
    const n = await svc.notify(me.user, { dedupeKey: 'b', title: 'Bye', module: 'finance' });
    expect((await other.post(`/notifications/${n.id}/action`, { action: 'dismiss' })).status).toBe(404);
    await me.post(`/notifications/${n.id}/action`, { action: 'dismiss' });
    expect((await items()).some((x) => x.id === n.id)).toBe(false);
  });
});
describe('web push', () => {
  it('accepts only real push services, sends, and forgets expired subscriptions', async () => {
    const { transport, inQuietHours } = await import('../../src/modules/notifications/push.js');
    const keys = { p256dh: 'k', auth: 'a' };
    expect((await me.post('/notifications/push', { endpoint: 'http://169.254.169.254/latest', keys })).status).toBe(400);
    expect((await me.post('/notifications/push', { endpoint: 'https://fcm.googleapis.com.evil.example/x', keys })).status).toBe(400);
    await me.post('/notifications/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys });
    const send = vi.spyOn(transport, 'send').mockResolvedValue({});
    expect((await me.post('/notifications/push/test')).body.sent).toBe(1);
    expect(JSON.parse(send.mock.calls[0][1]).title).toBe('Notifications work');
    expect(send.mock.calls[0][2]).toMatchObject({ TTL: 12 * 3600, urgency: 'high' }); // still arrives after the phone was off
    send.mockRejectedValue(Object.assign(new Error('gone'), { statusCode: 410 }));
    expect((await me.post('/notifications/push/test')).body.sent).toBe(0);
    send.mockResolvedValue({});
    expect((await me.post('/notifications/push/test')).body.sent).toBe(0);
    expect(inQuietHours({ quietFrom: '22:00', quietTo: '07:00' }, TZ, at('23:30'))).toBe(true);
    expect(inQuietHours({ quietFrom: '22:00', quietTo: '07:00' }, TZ, at('12:00'))).toBe(false);
  });
});
describe('dashboard', () => {
  it('starts empty and reflects real data', async () => {
    const fresh = await signIn(ctx, 'fresh@example.com');
    const today = todayKey(TZ);
    expect((await fresh.get('/dashboard')).body).toMatchObject({ tasks: [], now: null, next: null, overdue: [], progress: { total: 0, percent: 0 } });
    const t = (await fresh.post('/tasks', { title: 'A', date: today })).body;
    await fresh.post('/tasks', { title: 'B', date: today });
    await fresh.post('/tasks', { title: 'Old', date: addDays(today, -2) });
    await fresh.post('/tasks', { title: 'Later', date: addDays(today, 1), startTime: '09:00' });
    await fresh.put(`/tasks/${t.taskId}/status`, { date: today, status: 'completed' });
    const d = (await fresh.get('/dashboard')).body;
    expect(d.progress).toEqual({ total: 2, completed: 1, percent: 50 });
    expect([d.overdue.map((x) => x.title), d.next.title]).toEqual([['Old'], 'Later']);
  });
  it('picks what is running now and what comes next', async () => {
    const { pickNowAndNext } = await import('../../src/modules/dashboard/service.js');
    const t = (title, startTime, endTime = null, status = 'pending') => ({ title, startTime, endTime, status });
    const day = [t('Done', '09:00', '12:00', 'completed'), t('Work', '09:00', '11:00'), t('Tea', '11:00'), t('Gym', '18:00')];
    const at2 = (time) => { const r = pickNowAndNext(day, time); return [r.now?.title, r.next?.title]; };
    expect([at2('10:00'), at2('11:30'), at2('13:00'), at2('20:00')]).toEqual([['Work', 'Tea'], ['Tea', 'Gym'], [undefined, 'Gym'], [undefined, undefined]]);
  });
});
