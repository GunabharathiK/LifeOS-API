import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
const creds = { name: 'Owner', email: 'Owner@Example.com', password: 'correct horse battery' };
const post = (url, body) => request(ctx.app).post(`/api${url}`).set('X-Requested-With', 'mlo').send(body);

describe('authentication', () => {
  let cookie;
  it('registers the owner, sets a protected cookie and never returns the hash', async () => {
    expect((await request(ctx.app).get('/api/auth/status')).body.registrationOpen).toBe(true);
    const res = await post('/auth/register', creds);
    expect(res.status).toBe(201);
    expect(res.headers['set-cookie'][0]).toMatch(/HttpOnly/);
    expect(res.headers['set-cookie'][0]).toMatch(/SameSite=Strict/);
    expect(res.body.user).toMatchObject({ email: 'owner@example.com', timezone: 'Asia/Kolkata' });
    expect(JSON.stringify(res.body)).not.toMatch(/hash/i);
    cookie = res.headers['set-cookie'][0].split(';')[0];
  });
  it('closes registration after the first account', async () => {
    const res = await post('/auth/register', { ...creds, email: 'other@example.com' });
    expect([res.status, res.body.error.code]).toEqual([403, 'REGISTRATION_CLOSED']);
  });
  it('validates registration input', async () => {
    const res = await post('/auth/register', { name: '', email: 'nope', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.field).sort()).toEqual(['email', 'name', 'password']);
  });
  it('gives the same error for a wrong password and an unknown email', async () => {
    const a = await post('/auth/login', { email: creds.email, password: 'wrong password' });
    const b = await post('/auth/login', { email: 'nobody@example.com', password: 'wrong password' });
    expect(a.status).toBe(401);
    expect(a.body).toEqual(b.body);
  });
  it('protects private endpoints and rejects forged tokens', async () => {
    expect((await request(ctx.app).get('/api/tasks/overdue')).status).toBe(401);
    expect((await request(ctx.app).get('/api/auth/me').set('Cookie', 'mlo_session=abc.def.ghi')).status).toBe(401);
    expect((await request(ctx.app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(200);
  });
  it('blocks mutations without the app header or from a foreign origin', async () => {
    expect((await request(ctx.app).post('/api/auth/login').send(creds)).status).toBe(403);
    expect((await post('/auth/login', creds).set('Origin', 'https://evil.example')).status).toBe(403);
    expect((await post('/auth/login', creds).set('Origin', 'http://localhost:5173')).status).toBe(200);
  });
  it('rejects query-operator injection', async () => {
    expect((await post('/auth/login', { email: { $gt: '' }, password: { $gt: '' } })).status).toBe(400);
  });
  it('changing the password signs out old sessions', async () => {
    const res = await post('/auth/password', { currentPassword: creds.password, newPassword: 'another long password' }).set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect((await request(ctx.app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
    expect((await post('/auth/login', { email: creds.email, password: 'another long password' })).status).toBe(200);
  });
  it('updates preferences without wiping the others', async () => {
    const me = await signIn(ctx, 'prefs@example.com');
    const res = await me.patch('/auth/me', { preferences: { notifications: { push: false } } });
    expect(res.body.user.preferences).toMatchObject({ currency: 'INR', notifications: { push: false, inApp: true } });
    expect((await me.patch('/auth/me', { timezone: 'Mars/Base' })).status).toBe(400);
  });
});

describe('categories', () => {
  it('seeds defaults, supports subcategories and isolates users', async () => {
    const a = await signIn(ctx, 'a@example.com');
    const b = await signIn(ctx, 'b@example.com');
    const list = (await a.get('/categories?kind=expense')).body;
    expect(list).toHaveLength(13);
    const sub = await a.post('/categories', { kind: 'expense', name: 'Street food', parentId: list[0].id });
    expect(sub.status).toBe(201);
    expect((await a.post('/categories', { kind: 'expense', name: 'Too deep', parentId: sub.body.id })).status).toBe(400);
    expect((await a.post('/categories', { kind: 'expense', name: 'food' })).status).toBe(409);
    expect((await b.get(`/categories/${sub.body.id}`)).status).toBe(404);
    expect((await a.patch(`/categories/${sub.body.id}`, { name: 'Snacks' })).body).toMatchObject({ name: 'Snacks', parentId: list[0].id });
  });
});
