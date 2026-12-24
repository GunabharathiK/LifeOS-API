import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
const b64 = (n) => randomBytes(n).toString('base64');
const blob = () => ({ v: 1, salt: b64(32), iv: b64(12), ct: b64(272) });
const master = (proof) => ({ kdf: { algorithm: 'argon2id', t: 3, m: 65536, p: 1, salt: b64(32) }, proof, keys: { vault: blob(), pin: blob() } });
const id = () => randomBytes(12).toString('hex');
const db = (name) => mongoose.connection.collection(name);

/** A client that also sends the token of an unlocked vault. */
const withToken = (me, token) => Object.fromEntries(['get', 'post', 'put', 'patch', 'delete'].map((m) => [m, (url, body) => {
  const r = request(ctx.app)[m](`/api/vault${url}`).set('Cookie', me.cookie).set('X-Requested-With', 'mlo').set('X-Vault-Token', token);
  return body === undefined ? r : r.send(body);
}]));
async function newVault(email) {
  const me = await signIn(ctx, email);
  const proof = b64(32); const recoveryProof = b64(32);
  const setup = { master: master(proof), recovery: { proof: recoveryProof, keys: { vault: blob(), pin: blob() } }, autoLockMinutes: 5 };
  const res = await me.post('/vault/setup', setup);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { me, proof, recoveryProof, setup, vault: withToken(me, res.body.token) };
}
const record = (over) => ({ id: id(), type: 'login', payload: blob(), favorite: false, ...over });

describe('vault access', () => {
  let v;
  beforeAll(async () => { v = await newVault('access@example.com'); });
  it('can be set up only once', async () => expect((await v.me.post('/vault/setup', v.setup)).body.error.code).toBe('VAULT_EXISTS'));
  it('stays closed to a normal LifeOS session', async () => {
    for (const [method, url, body] of [['get', '/records'], ['post', '/records', record()], ['del', `/records/${id()}`], ['get', '/audit'], ['post', '/backup', { proof: v.proof }], ['post', '/restore', {}], ['patch', '/settings', {}], ['put', '/recovery', {}]]) {
      const res = await v.me[method](`/vault${url}`, body);
      expect([res.status, res.body.error.code], url).toEqual([423, 'VAULT_LOCKED']);
    }
    expect((await withToken(v.me, 'made-up').get('/records')).status).toBe(423);
  });
  it('gives the lock screen no key material', async () => {
    const { body } = await v.me.get('/vault');
    expect(Object.keys(body).sort()).toEqual(['autoLockMinutes', 'devices', 'hasRecovery', 'initialized', 'kdf']);
  });
  it('opens with the right proof, and a lock ends that session', async () => {
    const res = await v.me.post('/vault/unlock', { proof: v.proof });
    expect(res.body.key).toEqual(v.setup.master.keys.vault);
    expect(JSON.stringify(res.body)).not.toContain(v.setup.master.keys.pin.ct);
    const session = withToken(v.me, res.body.token);
    expect((await session.get('/records')).status).toBe(200);
    expect((await session.post('/lock', { reason: 'manual' })).status).toBe(204);
    expect((await session.get('/records')).status).toBe(423);
    expect((await v.vault.get('/records')).status).toBe(200);
  });
  it('ends sessions when they expire', async () => {
    const { token } = (await v.me.post('/vault/unlock', { proof: v.proof })).body;
    await db('vault_settings').updateOne({ userId: v.me.user._id }, { $set: { 'sessions.$[].expiresAt': new Date(0) } });
    expect((await withToken(v.me, token).get('/records')).status).toBe(423);
  });
  it("won't accept another person's token or show their records", async () => {
    const a = await newVault('a@example.com'); const b = await newVault('b@example.com');
    const mine = record(); await a.vault.post('/records', mine);
    const token = (await a.me.post('/vault/unlock', { proof: a.proof })).body.token;
    expect((await withToken(b.me, token).get('/records')).status).toBe(423);
    expect((await b.vault.get('/records')).body.records).toEqual([]);
    expect((await b.vault.put(`/records/${mine.id}`, { payload: blob(), revision: 1 })).status).toBe(404);
    expect((await b.vault.delete(`/records/${mine.id}`)).status).toBe(404);
    expect((await b.vault.post('/restore', { replace: true, records: [{ ...mine, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }], categories: [], total: 1 })).status).toBe(409);
    expect((await a.vault.get('/records')).body.records[0].payload).toEqual(mine.payload);
  });
});

describe('wrong attempts', () => {
  it('blocks after five, even for the right password, then lets go', async () => {
    const v = await newVault('guess@example.com');
    const tries = await Promise.all(Array.from({ length: 12 }, () => v.me.post('/vault/unlock', { proof: b64(32) })));
    expect(tries.filter((r) => r.status === 403).length).toBe(5);
    expect((await v.me.post('/vault/unlock', { proof: v.proof })).body.error.code).toBe('VAULT_BLOCKED');
    expect((await v.me.post('/vault/verify', { method: 'recovery', proof: v.recoveryProof })).status).toBe(429);
    await db('vault_settings').updateOne({ userId: v.me.user._id }, { $set: { blockedUntil: new Date(0) } });
    expect((await v.me.post('/vault/unlock', { proof: v.proof })).status).toBe(200);
    expect(await db('vault_settings').findOne({ userId: v.me.user._id })).toMatchObject({ failedAttempts: 0, blockedUntil: null });
  });
});

describe('records', () => {
  let v;
  beforeAll(async () => { v = await newVault('records@example.com'); });
  it('creates, updates, favourites, marks and deletes', async () => {
    const r = record({ type: 'bank' });
    expect((await v.vault.post('/records', r)).status).toBe(201);
    const next = blob();
    const updated = (await v.vault.put(`/records/${r.id}`, { payload: next, revision: 1 })).body;
    expect(updated).toMatchObject({ id: r.id, revision: 2, payload: next });
    const fav = (await v.vault.put(`/records/${r.id}/favorite`, { favorite: true })).body;
    expect(fav).toMatchObject({ favorite: true, updatedAt: updated.updatedAt });
    expect((await v.vault.post(`/records/${r.id}/access`)).body).toMatchObject({ updatedAt: updated.updatedAt, lastAccessedAt: expect.any(String) });
    expect((await v.vault.put(`/records/${r.id}`, { payload: blob(), revision: 1 })).body.error.code).toBe('STALE');
    expect((await v.vault.delete(`/records/${r.id}`)).status).toBe(204);
    expect((await v.vault.get('/records')).body.records).toEqual([]);
  });
  it('refuses anything that is not encrypted', async () => {
    const pin = '4821';
    for (const bad of [{ ...record(), password: 'hunter2' }, record({ payload: { ...blob(), pin } }), record({ payload: { password: 'hunter2' } }), record({ payload: 'hunter2' }), record({ payload: { ...blob(), ct: 'my secret text, not base64' } })]) {
      const res = await v.vault.post('/records', bad);
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toMatch(/hunter2|4821|my secret/);
    }
    expect((await v.me.post('/vault/setup', { ...v.setup, masterPassword: 'x' })).status).toBe(400);
    expect(await db('vault_records').countDocuments({ userId: v.me.user._id })).toBe(0);
  });
  it('refuses weak key settings', async () => {
    const me = await signIn(ctx, 'weak@example.com');
    const weak = { ...v.setup, master: { ...v.setup.master, kdf: { ...v.setup.master.kdf, m: 1024 } } };
    expect((await me.post('/vault/setup', weak)).status).toBe(400);
  });
  it('keeps categories', async () => {
    const c = { id: id(), payload: blob() };
    expect((await v.vault.post('/categories', c)).status).toBe(201);
    const payload = blob();
    expect((await v.vault.put(`/categories/${c.id}`, { payload })).body.payload).toEqual(payload);
    expect((await v.vault.delete(`/categories/${c.id}`)).status).toBe(204);
  });
  it('is left out of the search shared by all modules', async () => {
    await v.vault.post('/records', record());
    expect(JSON.stringify((await v.me.get('/search?q=login')).body)).not.toContain('vault');
  });
});

describe('fingerprint unlock', () => {
  const passkey = async (v) => { const credentialId = randomBytes(16).toString('base64url'); const _id = new mongoose.Types.ObjectId(); await db('passkeys').insertOne({ _id, userId: v.me.user._id, name: 'Phone', rpID: 'localhost', credentialId, publicKey: Buffer.alloc(1) }); return { credentialId, passkeyId: String(_id) }; };
  const device = (credentialId, proof = b64(32)) => ({ credentialId, name: 'Phone', salt: b64(32), proof, key: blob() });
  it('is added only with the master password, for a device of this account', async () => {
    const v = await newVault('finger@example.com'); const { credentialId } = await passkey(v); const d = device(credentialId);
    expect((await v.me.put('/vault/devices', { proof: v.proof, device: d })).status).toBe(423);
    expect((await v.vault.put('/devices', { proof: b64(32), device: d })).status).toBe(403);
    expect((await v.vault.put('/devices', { proof: v.proof, device: device('someone-elses') })).status).toBe(400);
    expect((await v.vault.put('/devices', { proof: v.proof, device: { ...d, secret: 'x' } })).status).toBe(400);
    expect((await v.vault.put('/devices', { proof: v.proof, device: d })).status).toBe(204);
    const status = (await v.me.get('/vault')).body;
    expect(status.devices).toEqual([{ credentialId, name: 'Phone', salt: d.salt }]); // no wrapped key or proof before unlocking
    const res = await v.me.post('/vault/unlock', { proof: d.proof, credentialId });
    expect([res.status, res.body.key]).toEqual([200, d.key]);
    expect((await withToken(v.me, res.body.token).get('/records')).status).toBe(200);
    expect(JSON.stringify(await db('vault_settings').findOne({ userId: v.me.user._id }))).not.toContain(d.proof);
  });
  it('opens nothing with a wrong or borrowed proof, and never hands out the PIN key', async () => {
    const v = await newVault('finger2@example.com'); const { credentialId } = await passkey(v); const d = device(credentialId);
    await v.vault.put('/devices', { proof: v.proof, device: d });
    for (const body of [{ proof: b64(32), credentialId }, { proof: v.proof, credentialId }, { proof: d.proof }, { proof: d.proof, credentialId: 'unknown' }]) expect((await v.me.post('/vault/unlock', body)).status).toBe(403);
    expect((await v.me.post('/vault/verify', { method: 'device', proof: d.proof })).status).toBe(400);
  });
  it('ends when the device is removed or the master password changes, and is left out of backups', async () => {
    const v = await newVault('finger3@example.com'); const a = await passkey(v); const b = await passkey(v); const [da, dB] = [device(a.credentialId), device(b.credentialId)];
    for (const d of [da, dB]) await v.vault.put('/devices', { proof: v.proof, device: d });
    expect(JSON.stringify((await v.vault.post('/backup', { proof: v.proof })).body)).not.toContain(da.key.ct);
    expect((await v.me.del(`/auth/passkeys/${a.passkeyId}`)).status).toBe(204);
    expect((await v.me.post('/vault/unlock', { proof: da.proof, credentialId: a.credentialId })).status).toBe(403);
    expect((await v.me.post('/vault/unlock', { proof: dB.proof, credentialId: b.credentialId })).status).toBe(200);
    await v.me.put('/vault/master', { method: 'master', proof: v.proof, master: master(b64(32)) });
    expect((await v.me.post('/vault/unlock', { proof: dB.proof, credentialId: b.credentialId })).status).toBe(403);
    expect((await v.me.get('/vault')).body.devices).toEqual([]);
  });
});

describe('password, recovery, backup and erasing', () => {
  it('changes the password only with proof, and locks every other session', async () => {
    const v = await newVault('change@example.com'); const next = b64(32);
    expect((await v.me.put('/vault/master', { method: 'master', proof: b64(32), master: master(next) })).status).toBe(403);
    const { token } = (await v.me.put('/vault/master', { method: 'recovery', proof: v.recoveryProof, master: master(next) })).body;
    expect((await v.vault.get('/records')).status).toBe(423);
    expect((await withToken(v.me, token).get('/records')).status).toBe(200);
    expect((await v.me.post('/vault/unlock', { proof: v.proof })).status).toBe(403);
    expect((await v.me.post('/vault/unlock', { proof: next })).status).toBe(200);
  });
  it('turns the recovery key off', async () => {
    const v = await newVault('norecovery@example.com');
    expect((await v.vault.put('/recovery', { proof: v.proof, recovery: null })).status).toBe(204);
    expect((await v.me.post('/vault/verify', { method: 'recovery', proof: v.recoveryProof })).status).toBe(403);
    expect((await v.me.get('/vault')).body.hasRecovery).toBe(false);
  });
  it('backs up without proof hashes, and restores with or without replacing', async () => {
    const v = await newVault('backup@example.com'); const r = record({ favorite: true });
    await v.vault.post('/records', r);
    expect((await v.vault.post('/backup', { proof: b64(32) })).status).toBe(403);
    const file = (await v.vault.post('/backup', { proof: v.proof })).body;
    expect(file).toMatchObject({ format: 'lifeos-vault-backup', keys: v.setup.master.keys, records: [{ id: r.id, payload: r.payload }] });
    expect(JSON.stringify(file)).not.toMatch(/proof/i);
    const changed = blob(); await v.vault.put(`/records/${r.id}`, { payload: changed, revision: 1 });
    const gone = { ...record(), createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' };
    const send = (replace) => v.vault.post('/restore', { replace, records: [...file.records, gone], categories: [{ id: id(), payload: blob() }], total: 2 });
    expect((await send(false)).status).toBe(204);
    const list = (await v.vault.get('/records')).body;
    expect(list.records.find((x) => x.id === r.id).payload).toEqual(changed);
    expect(list.records.find((x) => x.id === gone.id)).toMatchObject({ createdAt: gone.createdAt, updatedAt: gone.updatedAt, revision: 1 });
    expect((await send(true)).status).toBe(204);
    expect((await v.vault.get('/records')).body.records.find((x) => x.id === r.id)).toMatchObject({ payload: r.payload, revision: 3 });
  });
  it('erases everything only with the LifeOS password', async () => {
    const v = await newVault('erase@example.com'); await v.vault.post('/records', record());
    const { default: bcrypt } = await import('bcryptjs');
    await db('users').updateOne({ _id: v.me.user._id }, { $set: { passwordHash: await bcrypt.hash('lifeos-password', 4) } });
    expect((await v.me.post('/vault/erase', { password: 'wrong' })).status).toBe(400);
    expect(await db('vault_records').countDocuments({ userId: v.me.user._id })).toBe(1);
    expect((await v.me.post('/vault/erase', { password: 'lifeos-password' })).status).toBe(204);
    expect(await db('vault_records').countDocuments({ userId: v.me.user._id })).toBe(0);
    expect((await v.me.get('/vault')).body).toEqual({ initialized: false });
  });
  it('writes a history of events, with no content, names or proofs', async () => {
    const v = await newVault('audit@example.com'); const r = record();
    await v.me.post('/vault/unlock', { proof: b64(32) }); await v.me.post('/vault/unlock', { proof: v.proof });
    await v.vault.post('/records', r); await v.vault.put(`/records/${r.id}`, { payload: blob(), revision: 1 }); await v.vault.delete(`/records/${r.id}`);
    await v.vault.post('/backup', { proof: v.proof }); await v.vault.post('/restore', { replace: false, records: [], categories: [], total: 0 });
    const log = (await v.vault.get('/audit')).body;
    expect(log.map((e) => e.event).reverse()).toEqual(['vault.created', 'vault.unlock_failed', 'vault.unlocked', 'record.created', 'record.updated', 'record.deleted', 'backup.created', 'backup.restored']);
    expect(JSON.stringify(log)).not.toContain(r.payload.ct); expect(JSON.stringify(log)).not.toContain(v.proof);
    const stored = JSON.stringify(await db('vault_settings').findOne({ userId: v.me.user._id }));
    expect(stored).not.toContain(v.proof); expect(stored).not.toContain(v.recoveryProof);
  });
});
