import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, inject } from 'vitest';

/** Connects to a fresh database for the calling test file and returns a lazily built app. */
export function useApp() {
  const ctx = {};
  beforeAll(async () => {
    const url = new URL(inject('mongoUri'));
    url.pathname = `/t_${randomUUID().slice(0, 12)}`;
    const { createApp } = await import('../../src/app/app.js');
    const { connectDb } = await import('../../src/config/db.js');
    await connectDb(url.toString());
    ctx.app = createApp();
  });
  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  return ctx;
}

let nextPhone = 9000000000;
/** A signed-in API client. The label only names the account in the test. Extra users are created directly, because registration closes after the first. */
export async function signIn(ctx, label = 'me@example.com') {
  const { User } = await import('../../src/modules/auth/model.js');
  const { emit } = await import('../../src/shared/bus.js');
  const { issueToken } = await import('../../src/modules/auth/service.js');
  const user = await User.create({ name: `Tester ${label}`, phone: String(nextPhone++), passwordHash: 'unused' });
  await emit('user.created', { userId: user.id, user });
  const cookie = `mlo_session=${issueToken(user)}`;
  const call = (method) => async (url, body) => {
    const r = request(ctx.app)[method](`/api${url}`).set('Cookie', cookie).set('X-Requested-With', 'mlo');
    return body === undefined ? r : r.send(body);
  };
  return { user, cookie, get: call('get'), post: call('post'), patch: call('patch'), put: call('put'), del: call('delete') };
}
