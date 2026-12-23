import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startGoogle } from '../support/google.js';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
let me; let other; let google; let model;
beforeAll(async () => {
  google = await startGoogle(); Object.assign((await import('../../src/modules/drive/google.js')).endpoints, google.endpoints); model = await import('../../src/modules/drive/model.js');
  me = await signIn(ctx, 'drive@example.com'); other = await signIn(ctx, 'stranger@example.com');
  const { add, FOLDER, DOC } = google;
  add('fold-work', 'Work', FOLDER); add('fold-2026', '2026', FOLDER, { parents: ['fold-work'] });
  add('file-pass', 'Passport.pdf', 'application/pdf', { content: '%PDF-1.4 passport\n%%EOF', modifiedTime: '2026-03-01T00:00:00.000Z' });
  add('file-plan', 'Plan', DOC, { parents: ['fold-2026'], modifiedTime: '2026-04-01T00:00:00.000Z' }); add('file-odd', "O'Brien \\ notes.txt", 'text/plain', { content: 'hello', modifiedTime: '2025-01-01T00:00:00.000Z' });
  add('file-page', 'page.html', 'text/html', { content: '<script>1</script>' }); add('file-ravi', 'Ravi.txt', 'text/plain', { content: 'hi', ownedByMe: false, parents: undefined }); add('file-lock', 'Locked.pdf', 'application/pdf', { locked: true });
});
afterAll(() => google.close());
const start = async (who, access = 'read') => (await who.post('/drive/connect', { access })).body.url;
/** What the browser does: visit Google, then bring back what it adds to the address. */
const visit = async (url) => { const r = await fetch(url, { redirect: 'manual' }); expect(r.status).toBe(302); const back = new URL(r.headers.get('location')); return { address: back.origin + back.pathname, code: back.searchParams.get('code'), state: back.searchParams.get('state') }; };
const connect = async (who, access) => { const { code, state } = await visit(await start(who, access)); return who.post('/drive/connect/finish', { code, state }); };
const at = (id) => `/files/items/google_drive/${id}`;
const list = async (q = '', who = me) => (await who.get(`/files/items?${q}`)).body;
const names = async (q) => (await list(q)).items.map((i) => i.name);

describe('connecting', () => {
  it('shows nothing as connected until Google has confirmed it', async () => {
    expect((await me.get('/drive')).body).toEqual({ configured: true, state: 'none' }); expect((await list()).sources.google_drive.state).toBe('none'); expect((await me.get(at('file-pass'))).body.error.code).toBe('DRIVE_NOT_CONNECTED');
    const url = new URL(await start(me)); const p = url.searchParams;
    expect(p.get('scope')).toBe(google.READ); expect(p.get('redirect_uri')).toBe('http://localhost:5173/files/drive/connect'); expect(p.get('code_challenge_method')).toBe('S256'); expect(p.get('prompt')).toContain('consent');
    expect((await me.get('/drive')).body.state).toBe('none');
  });
  it('accepts a sign-in once, from the person who began it, with its own code', async () => {
    const back = await visit(await start(me)); const body = { code: back.code, state: back.state };
    expect((await request(ctx.app).post('/api/drive/connect/finish').set('X-Requested-With', 'mlo').send(body)).status).toBe(401);
    expect((await other.post('/drive/connect/finish', body)).status).toBe(400); expect((await me.post('/drive/connect/finish', { ...body, state: 'x'.repeat(43) })).status).toBe(400);
    const old = await visit(await start(me)); await model.OAuthAttempt.updateMany({}, { expiresAt: new Date(Date.now() - 1) }); expect((await me.post('/drive/connect/finish', { code: old.code, state: old.state })).status).toBe(400);
    const a = await visit(await start(me)); const b = await visit(await start(me)); expect((await me.post('/drive/connect/finish', { code: a.code, state: b.state })).status).toBe(400); // PKCE ties code and attempt together
    google.state.partial = true; expect((await connect(me)).body.error.message).toMatch(/not allowed/); google.state.partial = false; expect((await me.get('/drive')).body.state).toBe('none');
    const again = await visit(await start(me)); expect((await me.post('/drive/connect/finish', { code: again.code, state: again.state })).body).toMatchObject({ state: 'connected', email: 'drive.owner@example.com', access: 'read' });
    expect((await me.post('/drive/connect/finish', { code: again.code, state: again.state })).status).toBe(400);
  });
  it('encrypts the refresh token and never sends any token out', async () => {
    const saved = await model.ConnectedAccount.findOne({ userId: me.user.id }).select('+refreshToken').lean(); expect(saved.refreshToken).toMatch(/^v1\./); expect(JSON.stringify(saved)).not.toMatch(/refresh-|access-/);
    for (const url of ['/drive', '/files/items', '/drive/quota', at('file-pass')]) expect(JSON.stringify((await me.get(url)).body)).not.toMatch(/refresh-|access-|v1\./);
    const { open } = await import('../../src/modules/drive/secrets.js'); expect(open(saved.refreshToken, me.user.id)).toMatch(/^refresh-/); expect(() => open(saved.refreshToken, other.user.id)).toThrow();
  });
});
describe('browsing with viewing only', () => {
  it('lists, searches, filters and opens folders, without copying anything', async () => {
    expect(await names('source=google_drive&sort=modified')).toEqual(['Plan', 'Passport.pdf', 'page.html', 'Locked.pdf', "O'Brien \\ notes.txt"]);
    expect(await names(`source=google_drive&q=${encodeURIComponent("O'Brien \\ n")}`)).toEqual(["O'Brien \\ notes.txt"]); expect(await names('source=google_drive&kind=document')).toEqual(['Plan']); expect(await names('source=google_drive&kind=other')).toEqual(['page.html']);
    expect(await names('source=google_drive&folderId=root&sort=name&dir=asc')).toEqual(['Work', 'Locked.pdf', "O'Brien \\ notes.txt", 'page.html', 'Passport.pdf']); expect(await names('source=google_drive&folderId=fold-2026')).toEqual(['Plan']); expect(await names('source=google_drive&view=shared')).toEqual(['Ravi.txt']);
    expect((await me.get('/drive/folders/fold-2026/path')).body.map((f) => f.name)).toEqual(['My Drive', 'Work', '2026']); expect((await me.get('/drive/count')).body).toEqual({ files: 5, complete: true });
    expect((await me.get('/drive/quota')).body).toMatchObject({ limit: 16106127360, used: 5368709120, available: 10737418240 }); expect((await list('', other)).items).toEqual([]);
    const { UploadedDocument } = await import('../../src/modules/files/model.js'); expect(await UploadedDocument.countDocuments({ userId: me.user.id })).toBe(0); expect((await me.get('/files/overview')).body.bytes).toBe(0);
  });
  it('previews and downloads through the server, and never shows a web page as one', async () => {
    expect((await me.get(`${at('file-pass')}/preview`)).body).toEqual({ type: 'pdf' }); expect((await me.get(`${at('file-odd')}/preview`)).body.text).toBe('hello');
    const doc = await me.get(`${at('file-plan')}/content`); expect(doc.headers['content-type']).toBe('application/pdf'); expect(doc.headers['content-disposition']).toMatch(/^inline.*Plan\.pdf/); expect((await me.get(`${at('file-plan')}/content?download=true`)).headers['content-disposition']).toMatch(/^attachment.*Plan\.docx/);
    const page = await me.get(`${at('file-page')}/content`); expect(page.headers['content-type']).toBe('application/octet-stream'); expect(page.headers['content-disposition']).toMatch(/^attachment/);
    expect((await me.get(at('file-lock'))).body.can.download).toBe(false); expect((await me.get(`${at('file-lock')}/content`)).status).toBe(403); expect((await other.get(`${at('file-pass')}/content`)).status).toBe(409); expect((await me.get(at('missing-id'))).status).toBe(404);
  });
  it('offers and allows no changes', async () => {
    const f = (await me.get(at('file-pass'))).body; expect(f.can).toMatchObject({ download: true, import: true, rename: false, trash: false, star: false }); const writes = google.state.log.filter((l) => !l.startsWith('GET')).length;
    for (const r of [await me.patch(at('file-pass'), { name: 'x' }), await me.post(`${at('file-pass')}/trash`), await me.del(at('file-pass'))]) expect(r.body.error.code).toBe('DRIVE_READ_ONLY');
    expect(google.state.log.filter((l) => !l.startsWith('GET'))).toHaveLength(writes);
  });
  it('merges both places in order, page by page, with nothing lost or repeated', async () => {
    const put = async (name) => { const j = (await me.post('/files/uploads', { name, size: 5 })).body; await request(ctx.app).put(`/api/files/uploads/${j.id}/content`).set('Cookie', me.cookie).set('X-Requested-With', 'mlo').attach('file', Buffer.from(name), name); };
    for (const n of ['Apple.txt', 'Night.txt', 'zebra 10.txt', 'zebra 9.txt']) await put(n);
    google.state.pageSize = 2;
    for (const sort of ['name', 'modified', 'size', 'type']) {
      const seen = []; let cursor = ''; do { const p = await list(`limit=3&sort=${sort}&dir=asc${cursor}`); expect(p.sources.google_drive.state).toBe('connected'); seen.push(...p.items); cursor = p.next && `&cursor=${p.next}`; } while (cursor);
      expect(seen, sort).toHaveLength(9); expect(new Set(seen.map((i) => i.id)).size).toBe(9); if (sort === 'name') expect(seen.map((i) => i.name)).toEqual(['Apple.txt', 'Locked.pdf', 'Night.txt', "O'Brien \\ notes.txt", 'page.html', 'Passport.pdf', 'Plan', 'zebra 9.txt', 'zebra 10.txt']);
    }
    google.state.pageSize = null; expect((await list('source=lifeos')).items.every((i) => i.source === 'lifeos')).toBe(true);
  });
  it('still shows LifeOS files when Google is down, and says so', async () => {
    google.state.down = true; const r = await list(); expect(r.items).toHaveLength(4); expect(r.sources.google_drive).toMatchObject({ state: 'error', message: expect.stringMatching(/isn't answering/) }); expect((await me.get('/files/items?source=google_drive')).status).toBe(502); google.state.down = false;
  }, 20_000);
});
describe('tokens', () => {
  it('renews an ended token once, even for many requests together', async () => {
    google.state.access.clear(); const before = google.state.tokenCalls; const all = await Promise.all(Array.from({ length: 5 }, () => me.get(at('file-pass')))); expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]); expect(google.state.tokenCalls - before).toBeLessThanOrEqual(2);
  });
  it('asks to reconnect after the permission is removed at Google', async () => {
    google.state.access.clear(); google.state.refresh.clear(); const r = await me.get(at('file-pass')); expect(r.status).toBe(409); expect(r.body.error.code).toBe('DRIVE_RECONNECT');
    expect((await me.get('/drive')).body.state).toBe('expired'); expect((await list()).sources.google_drive.state).toBe('expired'); expect((await model.ConnectedAccount.findOne({ userId: me.user.id }).select('+refreshToken')).refreshToken).toBeNull();
  });
});
describe('with changes allowed', () => {
  beforeAll(async () => { expect((await connect(me, 'write')).body).toMatchObject({ state: 'connected', access: 'write' }); });
  it('renames, moves, stars, copies, trashes, restores and deletes the original in Drive', async () => {
    const f = google.state.files.get('file-pass'); expect((await me.patch(at('file-pass'), { name: 'Passport 2030.pdf', starred: true })).body).toMatchObject({ id: 'file-pass', name: 'Passport 2030.pdf', starred: true });
    await me.patch(at('file-pass'), { folderId: 'fold-work' }); expect(f.parents).toEqual(['fold-work']); expect(await names('source=google_drive&view=starred')).toEqual(['Passport 2030.pdf']);
    const copy = (await me.post(`${at('file-pass')}/copy`)).body; expect(copy).toMatchObject({ source: 'google_drive', name: 'Copy of Passport 2030.pdf' }); expect((await me.patch(at('file-pass'), { tags: ['x'] })).status).toBe(400);
    expect((await me.del(at(copy.id))).status).toBe(403); expect(google.state.files.has(copy.id)).toBe(true); // never deleted straight away
    await me.post(`${at(copy.id)}/trash`); expect(await names('source=google_drive&view=trash')).toEqual(['Copy of Passport 2030.pdf']); expect(await names('source=lifeos&view=trash')).toEqual([]); await me.post(`${at(copy.id)}/restore`); expect(google.state.files.get(copy.id).trashed).toBe(false);
    await me.post(`${at(copy.id)}/trash`); expect((await me.del(at(copy.id))).status).toBe(204); expect(google.state.files.has(copy.id)).toBe(false);
    expect((await me.get(at('file-ravi'))).body.can).toMatchObject({ rename: false, trash: false, copy: true }); expect((await me.post(`${at('file-ravi')}/trash`)).body.error.code).toBe('DRIVE_FORBIDDEN'); expect((await me.get('/activity?module=files')).body.some((a) => /Renamed “Passport 2030/.test(a.summary))).toBe(true);
  });
  it('attaches a Drive file by its original id, and copies one into LifeOS only when asked', async () => {
    const { UploadedDocument } = await import('../../src/modules/files/model.js'); const count = () => UploadedDocument.countDocuments({ userId: me.user.id }); const before = await count();
    const [a, b] = await Promise.all([me.post('/files/references', { id: 'file-pass' }), me.post('/files/references', { id: 'file-pass' })]); const ref = a.status === 201 ? a.body : b.body; expect(await count()).toBe(before + 1); expect(ref).toMatchObject({ provider: 'google_drive', providerFileId: 'file-pass' });
    const job = (await me.post('/career/applications', { company: 'Zenith', title: 'Dev', attachments: [ref.id] })).body; expect(job.attachments).toEqual([ref.id]);
    expect((await me.get(at('file-pass'))).body.uses).toEqual([{ module: 'career', label: 'Zenith: Dev', link: `/career?open=${job.id}` }]); expect((await me.get(`/files/${ref.id}/content`)).body.toString()).toContain('passport'); expect((await other.get(`/files/${ref.id}/content`)).status).toBe(404);
    expect((await list('source=lifeos')).items.some((i) => i.id === ref.id)).toBe(false); expect((await me.get('/files/overview')).body.files).toBe(4); expect((await me.post('/files/references', { id: 'fold-work' })).status).toBe(400);
    const made = await me.post('/files/import', { id: 'file-pass' }); expect(made.status, JSON.stringify(made.body)).toBe(201); expect(made.body.source).toBe('lifeos'); expect(google.state.files.has('file-pass')).toBe(true); expect((await me.post('/files/import', { id: 'file-pass' })).body.error.code).toBe('DUPLICATE_FILE'); expect((await me.post('/files/import', { id: 'file-page' })).status).toBe(415);
  });
  it('disconnects: revokes at Google and forgets the tokens, and touches no file', async () => {
    const files = google.state.files.size; expect((await me.del('/drive')).body).toEqual({ revoked: true }); expect(google.state.refresh.size).toBe(0); expect(await model.ConnectedAccount.countDocuments({})).toBe(0); expect((await me.get('/drive')).body.state).toBe('none');
    expect((await me.get(at('file-pass'))).body.error.code).toBe('DRIVE_NOT_CONNECTED'); expect(google.state.files.size).toBe(files); expect((await list('source=lifeos')).items).toHaveLength(5);
  });
});
