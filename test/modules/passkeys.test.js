import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'correct horse battery';
const b64 = (b) => Buffer.from(b).toString('base64url');
const sha = (b) => createHash('sha256').update(b).digest();
const post = (url, body, { cookie, origin = ORIGIN } = {}) => { const r = request(ctx.app).post(`/api/auth${url}`).set('X-Requested-With', 'mlo').set('Origin', origin); return (cookie ? r.set('Cookie', cookie) : r).send(body ?? {}); };

/** Just enough CBOR for a key and an attestation. */
const cbor = (v) => {
  const head = (major, n) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
};
/** A phone with a fingerprint sensor. verified: false is a tap without the fingerprint. */
function phone() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' }); const id = randomBytes(16); let count = 0;
  const data = (flags, extra = Buffer.alloc(0)) => { const n = Buffer.alloc(4); n.writeUInt32BE(count += 1); return Buffer.concat([sha('localhost'), Buffer.from([flags]), n, extra]); };
  const client = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const wrap = (response) => ({ id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response });
  return {
    create({ challenge }) {
      const key = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const auth = data(0x45, Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id, key]));
      return wrap({ clientDataJSON: b64(client('webauthn.create', challenge, ORIGIN)), attestationObject: b64(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', auth]]))), transports: ['internal'] });
    },
    get({ challenge }, { verified = true, origin = ORIGIN } = {}) {
      const auth = data(verified ? 0x05 : 0x01); const json = client('webauthn.get', challenge, origin);
      return wrap({ clientDataJSON: b64(json), authenticatorData: b64(auth), signature: b64(sign('sha256', Buffer.concat([auth, sha(json)]), privateKey)) });
    },
  };
}

describe('fingerprint and face login', () => {
  let cookie; let owner; const mine = phone();
  const challenge = async () => (await post('/passkeys/login/start')).body;
  beforeAll(async () => {
    const res = await post('/register', { name: 'Owner', phone: '9876543210', password: PASSWORD });
    cookie = res.headers['set-cookie'][0].split(';')[0]; owner = res.body.user;
  });
  it('needs a session and the password to add a device', async () => {
    expect((await post('/passkeys/start', { password: PASSWORD })).status).toBe(401);
    expect((await post('/passkeys/start', { password: 'wrong password' }, { cookie })).status).toBe(400);
    expect((await request(ctx.app).get('/api/auth/status')).body.passkeys).toBe(false);
  });
  it('adds a device, requires the biometric check, and never exposes the key', async () => {
    const options = (await post('/passkeys/start', { password: PASSWORD }, { cookie })).body;
    expect(options).toMatchObject({ rp: { id: 'localhost' }, authenticatorSelection: { userVerification: 'required', residentKey: 'required', authenticatorAttachment: 'platform' } });
    const response = mine.create(options);
    expect((await post('/passkeys', { name: 'My phone', response }, { cookie })).status).toBe(201);
    expect((await post('/passkeys', { name: 'Again', response }, { cookie })).status).toBe(400); // the challenge is spent
    const list = (await request(ctx.app).get('/api/auth/passkeys').set('Cookie', cookie)).body;
    expect(list).toHaveLength(1); expect(list[0].name).toBe('My phone'); expect(JSON.stringify(list)).not.toMatch(/publicKey|credentialId/);
    expect((await request(ctx.app).get('/api/auth/status')).body.passkeys).toBe(true);
  });
  it('logs in without a number or password, once per challenge', async () => {
    const response = mine.get(await challenge());
    const res = await post('/passkeys/login', { response });
    expect([res.status, res.body.user?.id]).toEqual([200, owner.id]);
    expect(res.headers['set-cookie'][0]).toMatch(/HttpOnly/);
    expect((await post('/passkeys/login', { response })).status).toBe(401);
  });
  it('refuses a missing fingerprint, another site, an unknown device, a copied id and a made-up challenge', async () => {
    const tries = [mine.get(await challenge(), { verified: false }), mine.get(await challenge(), { origin: 'https://evil.example' }), phone().get(await challenge()), mine.get({ challenge: b64(randomBytes(32)) })];
    const forged = phone().get(await challenge()); const real = mine.get(await challenge()); tries.push({ ...forged, id: real.id, rawId: real.rawId });
    for (const response of tries) expect((await post('/passkeys/login', { response })).status).toBe(401);
    expect((await post('/passkeys/login/start', {}, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post('/passkeys/login', { response: { id: { $gt: '' } } })).status).toBe(400);
  });
  it("can't be removed by someone else, and stops working once removed", async () => {
    const other = await signIn(ctx); const [{ id }] = (await request(ctx.app).get('/api/auth/passkeys').set('Cookie', cookie)).body;
    expect((await other.del(`/auth/passkeys/${id}`)).status).toBe(404);
    expect((await request(ctx.app).delete(`/api/auth/passkeys/${id}`).set('Cookie', cookie).set('X-Requested-With', 'mlo')).status).toBe(204);
    expect((await post('/passkeys/login', { response: mine.get(await challenge()) })).status).toBe(401);
  });
});
