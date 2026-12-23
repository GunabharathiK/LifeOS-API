import fs from 'node:fs';
import net from 'node:net';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { docx, pptx, xlsx, zip } from '../support/office.js';
import { signIn, useApp } from '../support/helpers.js';

process.env.FILES_MAX_MB = '2'; process.env.FILES_QUOTA_MB = '5';
const ctx = useApp();
const fixture = (n) => fs.readFileSync(new URL(`../fixtures/${n}`, import.meta.url));
let me; let other;
beforeAll(async () => { me = await signIn(ctx, 'files@example.com'); other = await signIn(ctx, 'stranger@example.com'); });
const send = (who, id, data, name = 'x', query = '') => request(ctx.app).put(`/api/files/uploads/${id}/content${query}`).set('Cookie', who.cookie).set('X-Requested-With', 'mlo').attach('file', data, name);
const upload = async (name, data, { folderId, query, who = me } = {}) => { const job = await who.post('/files/uploads', { name, size: data.length, folderId }); return job.status === 201 ? send(who, job.body.id, data, name, query) : job; };
const put = async (name, data, options) => { const r = await upload(name, data, options); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body; };
const names = async (query) => (await me.get(`/files/items?${query}`)).body.items.map((i) => i.name);
const text = (s) => Buffer.from(s);
const at = (f) => `/files/items/lifeos/${f.id}`;

describe('uploading', () => {
  it('stores a file privately with its details, and keeps the storage key secret', async () => {
    const f = await put('Resume final.docx', docx('Asha Rao', 'Tom &amp; Jerry'));
    expect(f).toMatchObject({ source: 'lifeos', name: 'Resume final.docx', uploadedName: 'Resume final.docx', kind: 'document', extension: 'docx', suggestedCategory: 'career', category: null, starred: false, storage: 'local', checksum: expect.stringMatching(/^[a-f\d]{64}$/) });
    expect(JSON.stringify(f)).not.toMatch(/storageKey|userId/);
    const got = await request(ctx.app).get(`/api${at(f)}/content`).set('Cookie', me.cookie);
    expect(got.headers['content-disposition']).toMatch(/^attachment/); expect(got.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600' });
    for (const path of ['', '/content', '/preview']) expect((await request(ctx.app).get(`/api${at(f)}${path}`)).status).toBe(401);
  });
  it('checks the extension, the real content, the size and the remaining space', async () => {
    const status = async (n, d) => (await upload(n, d)).status;
    expect(await status('run.exe', text('MZ'))).toBe(415); expect(await status('page.html', text('<p>'))).toBe(415);
    expect(await status('fake.pdf', text('MZ not a pdf'))).toBe(415); expect(await status('fake.docx', text('plain'))).toBe(415); expect(await status('binary.txt', Buffer.from([1, 0, 2]))).toBe(415);
    expect(await status('macro.docx', zip({ '[Content_Types].xml': 'x', 'word/document.xml': 'x', 'word/vbaProject.bin': 'x' }))).toBe(415);
    expect(await status('cut.zip', zip({ a: 'b' }).subarray(0, 40))).toBe(400);
    expect((await me.post('/files/uploads', { name: 'big.txt', size: 3 * 1024 * 1024 })).status).toBe(413);
    expect((await put('wrong-name.png', fixture('photo.jpg'))).mimeType).toBe('image/jpeg'); // a phone's mistake is accepted, and corrected
    for (const n of [1, 2]) await put(`large${n}.txt`, Buffer.alloc(1_990_000, 64 + n));
    const full = await me.post('/files/uploads', { name: 'more.txt', size: 1_990_000 }); expect(full.status).toBe(413); expect(full.body.error.code).toBe('QUOTA_FULL');
    for (const f of (await me.get('/files/items?q=large')).body.items) { await me.post(`${at(f)}/trash`); await me.del(at(f)); }
  });
  it('asks before storing the same content twice', async () => {
    const first = await put('notes.txt', text('same words'));
    const again = await upload('copy.txt', text('same words')); expect(again.status).toBe(409); expect(again.body.error).toMatchObject({ code: 'DUPLICATE_FILE', details: { id: first.id } });
    await put('copy.txt', text('same words'), { query: '?allowDuplicate=true' });
    expect((await me.get(at(first))).body.duplicates).toHaveLength(1); expect((await me.get('/files/overview')).body.duplicates[0].files).toHaveLength(2);
  });
  it('leaves nothing behind when cancelled, and keeps a history', async () => {
    const job = (await me.post('/files/uploads', { name: 'stop.txt', size: 4 })).body;
    expect((await other.post(`/files/uploads/${job.id}/cancel`)).status).toBe(404);
    expect((await me.post(`/files/uploads/${job.id}/cancel`)).body.status).toBe('cancelled');
    expect((await send(me, job.id, text('stop'))).status).toBe(409); expect(await names('q=stop')).toEqual([]);
    const rows = (await me.get('/files/uploads')).body; expect(rows.find((r) => r.id === job.id).status).toBe('cancelled');
    expect(rows.some((r) => r.status === 'failed' && /not really a PDF/.test(r.error))).toBe(true); expect(rows.some((r) => r.status === 'completed')).toBe(true);
    expect((await other.get('/files/uploads')).body).toEqual([]);
  });
  it('refuses infected files, and everything when the scanner is silent', async () => {
    const { askClamav } = await import('../../src/modules/files/scan.js');
    const server = net.createServer((c) => { let all = Buffer.alloc(0); c.on('data', (d) => { all = Buffer.concat([all, d]); if (all.subarray(-4).equals(Buffer.alloc(4))) c.end(all.includes('EVIL') ? 'stream: Test FOUND\0' : 'stream: OK\0'); }); });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); }); const to = { host: '127.0.0.1', port: server.address().port };
    expect(await askClamav(text('fine'), to)).toEqual({ clean: true }); expect(await askClamav(text('EVIL'), to)).toEqual({ clean: false });
    server.close(); await expect(askClamav(text('fine'), to)).rejects.toThrow();
  });
});
describe('organising', () => {
  it('nests folders, and refuses twins, loops and other people', async () => {
    const all = (await me.post('/files/folders/suggested')).body; expect(all).toHaveLength(10); expect((await me.post('/files/folders/suggested')).body).toHaveLength(10);
    const parent = all.find((f) => f.name === 'Financial Documents'); const child = (await me.post('/files/folders', { name: '2026', parentId: parent.id })).body;
    expect((await me.post('/files/folders', { name: '2026', parentId: parent.id })).body.error.code).toBe('FOLDER_EXISTS');
    expect((await me.patch(`/files/folders/${parent.id}`, { parentId: child.id })).status).toBe(400); expect((await me.patch(`/files/folders/${child.id}`, { name: 'Year 2026', isStarred: true })).body).toMatchObject({ name: 'Year 2026', isStarred: true, parentId: parent.id });
    expect((await other.patch(`/files/folders/${child.id}`, { name: 'Mine' })).status).toBe(404); expect((await other.post('/files/folders', { name: 'x', parentId: child.id })).status).toBe(404); expect((await other.get('/files/folders')).body).toEqual([]);
    const bill = await put('bill.csv', text('Item,Cost\n"Rice, 5kg",425\n'), { folderId: child.id });
    expect(await names(`source=lifeos&folderId=${child.id}`)).toEqual(['bill.csv']); expect(await names(`source=lifeos&folderId=${parent.id}`)).toEqual([]); expect(await names(`source=lifeos&folderId=${parent.id}&q=bill`)).toEqual(['bill.csv']);
    expect((await me.patch(at(bill), { folderId: parent.id })).body.folderId).toBe(parent.id); await me.patch(at(bill), { folderId: child.id });
    expect((await me.del(`/files/folders/${parent.id}`)).body).toEqual({ trashed: 1 }); // the folder below goes too, and the file can come back
    expect((await me.get('/files/folders')).body).toHaveLength(9); expect((await me.post(`${at(bill)}/restore`)).body).toMatchObject({ folderId: null, trashed: false });
  });
  it('renames without losing the type, tags, stars, copies and finds', async () => {
    const f = await put('scan.pdf', fixture('assessment.pdf'));
    const r = (await me.patch(at(f), { name: 'Degree 10', tags: ['Uni', 'uni', 'Important'], category: 'education', description: 'Original paper' })).body;
    expect(r).toMatchObject({ name: 'Degree 10.pdf', uploadedName: 'scan.pdf', tags: ['uni', 'important'], category: 'education', suggestedCategory: null });
    expect((await me.patch(at(f), { name: 'a/b' })).status).toBe(400); expect((await me.patch(at(f), { storageKey: 'x' })).status).toBe(400);
    const starred = (await me.patch(at(f), { starred: true })).body; expect(starred.modifiedAt).toBe(r.modifiedAt); // starring isn't a change to the file
    const copy = (await me.post(`${at(f)}/copy`)).body; expect(copy.name).toBe('Copy of Degree 10.pdf');
    await me.patch(at(copy), { name: 'Degree 9' });
    expect(await names('kind=pdf&sort=name&dir=asc')).toEqual(['Degree 9.pdf', 'Degree 10.pdf']);
    expect(await names('view=starred')).toEqual(['Degree 10.pdf']); expect(await names('tag=uni&sort=name&dir=asc')).toHaveLength(2); expect(await names('q=original+paper')).toHaveLength(2); expect((await me.get('/files/tags')).body).toEqual(['important', 'uni']);
    expect(await names('from=2099-01-01')).toEqual([]); expect((await names('from=2020-01-01')).length).toBeGreaterThan(3);
    const kinds = (await me.get('/files/items?sort=type&dir=asc')).body.items.map((i) => i.kind); expect(kinds).toEqual([...kinds].sort());
    const seen = []; let cursor = ''; do { const p = (await me.get(`/files/items?limit=2&sort=type&dir=asc${cursor}`)).body; seen.push(...p.items.map((i) => i.id)); cursor = p.next && `&cursor=${p.next}`; } while (cursor);
    expect(new Set(seen).size).toBe(kinds.length); expect(seen).toHaveLength(kinds.length);
    expect((await me.get('/files/items?cursor=nonsense')).status).toBe(400);
    expect((await me.get('/search?q=degree')).body.find((g) => g.module === 'files').results).toHaveLength(2);
  });
  it('previews safely, and notes what was opened', async () => {
    const show = async (n, d) => { const f = await put(n, d); return (await me.get(`${at(f)}/preview`)).body; };
    expect((await show('letter.docx', docx('Dear &lt;you&gt;', 'Bye'))).sections[0].blocks).toEqual(['Dear <you>', 'Bye']);
    expect((await show('costs.xlsx', xlsx())).sheets).toEqual([{ name: 'Costs & more', rows: [['Item', '', '12.5'], [], ['Rice', '2026-12-23']] }]);
    expect((await show('talk.pptx', pptx())).sections).toEqual([{ title: 'Slide 1', blocks: ['Hello'] }]);
    expect((await show('list.csv', text('a;b\n"x;1";2'))).sheets[0].rows).toEqual([['a', 'b'], ['x;1', '2']]);
    expect((await show('page.txt', text('<script>alert(1)</script>'))).text).toContain('<script>'); expect((await show('old.zip', zip({ a: 'b' }))).type).toBe('none');
    const page = (await me.get('/files/items?q=page')).body.items[0]; const raw = await me.get(`${at(page)}/content`); expect(raw.headers['content-type']).toBe('text/plain; charset=utf-8'); expect(raw.headers['content-security-policy']).toContain('sandbox');
    expect((await names('view=recent&sort=opened')).slice(0, 2)).toEqual(['old.zip', 'page.txt']);
    const photo = (await me.get('/files/items?kind=image')).body.items[0]; expect((await me.get(`/files/${photo.id}/thumbnail`)).headers['content-type']).toBe('image/webp');
  });
  it('unpacks no more than a safe amount', async () => { const f = await put('bomb.docx', docx('a'.repeat(30 * 1024 * 1024))); expect((await me.get(`${at(f)}/preview`)).body.type).toBe('none'); });
});
describe('trash', () => {
  it('restores, deletes for good only from the trash, and is closed to others', async () => {
    const f = await put('secret.txt', text('private'));
    for (const r of [await other.get(at(f)), await other.get(`${at(f)}/content`), await other.get(`/files/${f.id}/content`), await other.get(`/files/${f.id}/thumbnail`), await other.patch(at(f), { name: 'x' }), await other.post(`${at(f)}/trash`), await other.post(`${at(f)}/copy`), await other.del(at(f))]) expect(r.status).toBe(404);
    expect((await me.del(at(f))).body.error.code).toBe('NOT_IN_TRASH');
    expect((await me.post(`${at(f)}/trash`)).body).toMatchObject({ trashed: true, trashedAt: expect.any(String), can: { restore: true, rename: false } });
    expect(await names('q=secret')).toEqual([]); expect(await names('source=lifeos&view=trash')).toContain('secret.txt'); expect((await me.patch(at(f), { name: 'x' })).status).toBe(409);
    await me.post(`${at(f)}/restore`); expect(await names('q=secret')).toEqual(['secret.txt']);
    await me.post(`${at(f)}/trash`); expect((await me.del(at(f))).status).toBe(204); expect((await me.get(`${at(f)}/content`)).status).toBe(404);
  });
});
describe('shared with other modules', () => {
  it('one file serves Career, Finance and Food without copies, and is kept while in use', async () => {
    const before = (await me.get('/files/overview')).body.files; const f = await put('offer.pdf', Buffer.concat([fixture('assessment.pdf'), text('\n')]));
    const job = (await me.post('/career/applications', { company: 'Zenith', title: 'Dev', attachments: [f.id] })).body;
    const account = (await me.post('/finance/accounts', { name: 'Bank', type: 'savings', openingBalance: 1000 })).body; const category = (await me.get('/categories?kind=expense')).body[0].id;
    expect((await me.post('/finance/transactions', { type: 'expense', title: 'Fee', amount: 100, date: '2026-12-01', accountId: account.id, categoryId: category, attachments: [f.id] })).status).toBe(201);
    await me.post('/food/recipes', { name: 'Dal', photoId: f.id });
    expect((await me.get(at(f))).body.uses.map((u) => u.module).sort()).toEqual(['career', 'finance', 'food']); expect((await me.get('/files/overview')).body.files).toBe(before + 1);
    expect((await other.post('/career/applications', { company: 'X', title: 'Y', attachments: [f.id] })).status).toBe(400);
    await me.post(`${at(f)}/trash`); expect((await me.get(`/files/${f.id}/content`)).status).toBe(200); // the records still open it
    expect((await me.del(at(f))).body.error.code).toBe('IN_USE'); expect((await me.del('/files/trash')).body.kept).toBe(1);
    await me.patch(`/career/applications/${job.id}`, { attachments: [] }); expect((await me.get(at(f))).body.uses).toHaveLength(2);
  });
  it('accepts office files as attachments, and shows them in My Files', async () => {
    const r = await request(ctx.app).post('/api/files').set('Cookie', me.cookie).set('X-Requested-With', 'mlo').attach('files', docx('CV'), 'cv.docx'); expect(r.status).toBe(201); expect(await names('q=cv')).toEqual(['cv.docx']);
  });
  it('goes through Smart Upload as the same file, and stays when taken out again', async () => {
    const f = await put('invite.png', fixture('interview.png')); const docs = await import('../../src/modules/documents/service.js');
    expect((await other.post('/documents/from-file', { fileId: f.id })).status).toBe(404); expect((await me.post('/documents/from-file', { fileId: f.id })).body.id).toBe(f.id);
    expect((await me.post(`${at(f)}/trash`)).body.error.code).toBe('BUSY'); await docs.drain();
    expect((await me.get(`/documents/${f.id}`)).body).toMatchObject({ document: { status: 'review' }, extraction: { type: 'interview' } }); expect(await names('q=invite')).toEqual(['invite.png']); expect((await me.get('/career/interviews')).body).toEqual([]);
    expect((await me.del(`/documents/${f.id}`)).status).toBe(204); expect((await me.get(`/documents/${f.id}`)).status).toBe(404); expect((await me.get(at(f))).status).toBe(200);
    const csv = (await me.get('/files/items?q=list')).body.items[0]; expect((await me.post('/documents/from-file', { fileId: csv.id })).status).toBe(400);
    const { ExtractedRecord } = await import('../../src/modules/documents/model.js'); await me.post('/documents/from-file', { fileId: f.id }); await docs.drain(); expect(await ExtractedRecord.countDocuments({ documentId: f.id })).toBe(1);
    await me.post(`${at(f)}/trash`); expect((await me.get('/documents')).body).toEqual([]); await me.del(at(f)); expect(await ExtractedRecord.countDocuments({ documentId: f.id })).toBe(0);
    await (await import('../../src/modules/documents/ocr.js')).stopOcr();
  }, 60_000);
});
