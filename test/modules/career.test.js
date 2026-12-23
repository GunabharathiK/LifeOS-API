import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { addDays, todayKey } from '../../src/shared/dates.js';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
const today = todayKey('Asia/Kolkata');
const day = addDays(today, 5);
let me;
beforeAll(async () => { me = await signIn(ctx); });
const calendar = async (from = day, to = addDays(day, 10)) => (await me.get(`/calendar?from=${from}&to=${to}`)).body.filter((e) => e.module === 'career');

describe('interviews', () => {
  let app; let interview;
  it('links to the known company, appears once in the calendar and advances the application', async () => {
    app = (await me.post('/career/applications', { company: 'Zenith Technologies Pvt Ltd', title: 'React Developer', status: 'applied' })).body;
    const res = await me.post('/career/interviews', { company: 'ZENITH', position: 'React Developer', round: 'Round 1', date: day, startTime: '11:00', endTime: '12:00', mode: 'video', url: 'https://meet.example.com/x' });
    interview = res.body;
    expect(res.status).toBe(201);
    expect(interview.applicationId).toBe(app.id);
    expect((await calendar()).map((e) => [e.title, e.scheduledDate, e.startTime, e.kind])).toEqual([['Interview: ZENITH, Round 1', day, '11:00', 'event']]);
    const detail = (await me.get(`/career/applications/${app.id}/detail`)).body;
    expect(detail.application.status).toBe('interview');
    expect(detail.application.history.map((h) => h.status)).toEqual(['applied', 'interview']);
    expect(detail.interviews).toHaveLength(1);
  });
  it('moves the same calendar entry when rescheduled and removes it when cancelled', async () => {
    await me.patch(`/career/interviews/${interview.id}`, { date: addDays(day, 2), startTime: '15:00', endTime: null });
    expect((await calendar()).map((e) => [e.scheduledDate, e.startTime])).toEqual([[addDays(day, 2), '15:00']]);
    expect((await me.get('/dashboard')).body.career.interviews).toHaveLength(1);
    await me.patch(`/career/interviews/${interview.id}`, { result: 'cancelled' });
    expect(await calendar()).toEqual([]);
  });
  it('validates times, links and ownership', async () => {
    const base = { company: 'X', date: day };
    expect((await me.post('/career/interviews', { ...base, startTime: '12:00', endTime: '11:00' })).status).toBe(400);
    expect((await me.post('/career/interviews', { ...base, url: 'javascript:alert(1)' })).status).toBe(400);
    const other = await signIn(ctx, 'other@example.com');
    expect((await other.post('/career/interviews', { ...base, applicationId: app.id })).status).toBe(404);
  });
});
describe('assessments', () => {
  it('needs a date, tracks the deadline, and is submitted by ticking the task', async () => {
    expect((await me.post('/career/assessments', { company: 'Acme', name: 'Coding test' })).status).toBe(400);
    const a = (await me.post('/career/assessments', { company: 'Acme', name: 'Coding test', deadline: day, deadlineTime: '18:00' })).body;
    const [entry] = (await calendar()).filter((e) => e.recordId === a.id);
    expect([entry.title, entry.kind]).toEqual(['Submit Coding test (Acme)', 'task']);
    await me.put(`/tasks/${entry.taskId}/status`, { date: day, status: 'completed' });
    expect((await me.get(`/career/assessments/${a.id}`)).body.status).toBe('submitted');
    await me.patch(`/career/assessments/${a.id}`, { result: 'passed' });
    expect((await calendar()).filter((e) => e.recordId === a.id)).toHaveLength(1);
  });
});
describe('applications', () => {
  it('schedules follow-ups until closed, and is searchable', async () => {
    const a = (await me.post('/career/applications', { company: 'Orbit Labs', title: 'QA', followUpDate: day })).body;
    expect((await calendar()).some((e) => e.title === 'Follow up with Orbit Labs')).toBe(true);
    const groups = (await me.get('/search?q=orbit')).body;
    expect(groups.find((g) => g.module === 'career').results[0].title).toBe('Orbit Labs: QA');
    await me.patch(`/career/applications/${a.id}`, { status: 'rejected' });
    expect((await calendar()).some((e) => e.title.includes('Orbit'))).toBe(false);
  });
});
describe('files', () => {
  const upload = (client, buf, name) => request(ctx.app).post('/api/files').set('Cookie', client.cookie).set('X-Requested-With', 'mlo').attach('files', buf, name);
  it('stores privately, serves only to the owner, and trusts content over names', async () => {
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'red' } }).png().toBuffer();
    const res = await upload(me, png, '..\\..\\evil/ résumé.png');
    expect(res.status).toBe(201);
    const [f] = res.body;
    expect(f.storageKey).toBeUndefined();
    expect(f.originalName).not.toMatch(/[\\/]/);
    const got = await me.get(`/files/${f.id}/content`);
    expect([got.status, got.headers['content-type'], got.headers['x-content-type-options']]).toEqual([200, 'image/png', 'nosniff']);
    const other = await signIn(ctx, 'thief@example.com');
    expect((await other.get(`/files/${f.id}/content`)).status).toBe(404);
    expect((await request(ctx.app).get(`/api/files/${f.id}/content`)).status).toBe(401);
    expect((await other.post('/career/applications', { company: 'X', title: 'Y', attachments: [f.id] })).status).toBe(400);
  });
  it('rejects disguised, damaged and oversized files', async () => {
    expect((await upload(me, Buffer.from('MZ fake program'), 'photo.png')).status).toBe(415);
    expect((await upload(me, Buffer.from('<svg onload=alert(1)>'), 'a.svg')).status).toBe(415);
    expect((await upload(me, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]), 'b.png')).status).toBe(400);
    expect((await upload(me, Buffer.alloc(16 * 1024 * 1024), 'big.png')).status).toBe(413);
  });
});
describe('question library', () => {
  it('stores and filters questions', async () => {
    await me.post('/notes', { kind: 'question', title: 'What is a closure?', topic: 'JavaScript' });
    await me.post('/notes', { kind: 'note', title: 'Other' });
    expect((await me.get('/notes?kind=question&q=closure')).body).toHaveLength(1);
  });
});
