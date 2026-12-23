import fs from 'node:fs';
import http from 'node:http';
import Anthropic from '@anthropic-ai/sdk';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signIn, useApp } from '../support/helpers.js';

const ctx = useApp();
const file = (n) => fs.readFileSync(new URL(`../fixtures/${n}`, import.meta.url));
let me; let docs; let model; let cats;
const send = (who, list, hint) => {
  const r = request(ctx.app).post('/api/documents').set('Cookie', who.cookie).set('X-Requested-With', 'mlo');
  if (hint) r.field('hint', hint);
  for (const [name, data] of list) r.attach('files', data ?? file(name), name);
  return r;
};
const upload = async (name, hint) => { const r = await send(me, [[name]], hint); expect(r.status).toBe(201); await docs.drain(); return (await me.get(`/documents/${r.body.uploaded[0].id}`)).body; };
const valuesOf = (d) => Object.fromEntries(Object.entries(d.extraction.fields).map(([k, v]) => [k, v.value]));
const save = (d, over = {}, type = d.extraction.type, extra = {}) => me.post(`/documents/${d.document.id}/save`, { type, values: { ...valuesOf(d), ...over }, ...extra });
const cat = (kind, key) => cats.find((c) => c.kind === kind && c.key === key).id;
beforeAll(async () => {
  docs = await import('../../src/modules/documents/service.js'); model = await import('../../src/modules/documents/model.js');
  me = await signIn(ctx); cats = (await me.get('/categories')).body;
});
afterAll(async () => (await import('../../src/modules/documents/ocr.js')).stopOcr());

describe('uploading', () => {
  it('keeps good files when one is bad, and trusts content over names', async () => {
    const r = await send(me, [['photo.jpg'], ['evil.png', Buffer.from('<script>alert(1)</script>')], ['page.pdf', Buffer.from('MZ not a pdf')]]);
    expect(r.status).toBe(201); expect(r.body.uploaded).toHaveLength(1); expect(r.body.failed.map((f) => f.name)).toEqual(['evil.png', 'page.pdf']);
    expect(r.body.uploaded[0]).not.toHaveProperty('storageKey');
    expect((await send(me, [['x.exe', Buffer.from('MZ')]])).status).toBe(400);
    await docs.drain();
    const d = (await me.get(`/documents/${r.body.uploaded[0].id}`)).body;
    expect(d.document.status).toBe('review'); expect(d.extraction).toMatchObject({ type: 'outfit', text: '' });
  });
  it('is private to its owner', async () => {
    const d = await upload('assessment.pdf'); const other = await signIn(ctx, 'other@example.com');
    for (const r of [await other.get(`/documents/${d.document.id}`), await other.get(`/files/${d.document.id}/content`), await other.post(`/documents/${d.document.id}/save`, { type: 'other' }), await other.post(`/documents/${d.document.id}/reject`), await other.del(`/documents/${d.document.id}`)]) expect(r.status).toBe(404);
    expect((await other.get('/documents')).body).toEqual([]);
    expect((await request(ctx.app).get(`/api/files/${d.document.id}/content`)).status).toBe(401);
  });
});
describe('confirming', () => {
  it('interview: nothing is saved before confirmation, then it links to the company and the calendar', async () => {
    const app = (await me.post('/career/applications', { company: 'Zenith Technologies Pvt Ltd', title: 'React Developer', status: 'applied' })).body;
    const d = await upload('interview.png');
    expect(d.document.status).toBe('review'); expect(d.extraction.type).toBe('interview'); expect(valuesOf(d).company).toBe('Zenith Technologies Pvt Ltd');
    expect((await me.get('/career/interviews')).body).toHaveLength(0);
    const both = await Promise.all([save(d), save(d)]); // a double click
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const [i] = (await me.get('/career/interviews')).body;
    expect(i).toMatchObject({ applicationId: app.id, date: '2026-12-28', startTime: '11:00', mode: 'video', attachments: [d.document.id] });
    expect((await me.get('/career/interviews')).body).toHaveLength(1);
    expect((await me.get(`/career/applications/${app.id}`)).body.status).toBe('interview');
    expect((await me.get('/tasks?from=2026-12-28&to=2026-12-28')).body.filter((t) => t.module === 'career')).toHaveLength(1);
    expect((await me.get(`/documents/${d.document.id}`)).body.document).toMatchObject({ status: 'organized', savedTo: { module: 'career', recordId: i.id } });
    expect((await me.del(`/documents/${d.document.id}`)).status).toBe(409); // the original stays with its record
    const again = await upload('interview.png');
    expect(again.duplicates[0].message).toMatch(/already saved/); expect((await save(again)).body.error.code).toBe('POSSIBLE_DUPLICATE');
    expect((await me.get(`/documents/${again.document.id}`)).body.document.status).toBe('review'); // a refused save can be corrected
  });
  it('receipt: becomes one expense, and the same receipt never counts twice', async () => {
    const account = (await me.post('/finance/accounts', { name: 'Everyday', type: 'savings', openingBalance: 1000000 })).body;
    const balance = async () => (await me.get(`/finance/accounts/${account.id}`)).body.currentBalance;
    const d = await upload('receipt.png');
    expect(valuesOf(d)).toMatchObject({ amount: 63105, expenseCategoryId: cat('expense', 'groceries'), accountId: account.id });
    expect((await save(d, { amount: 0 })).body.error.details[0].field).toBe('amount');
    expect((await save(d, { amount: 63100 })).status).toBe(200); // the person's correction wins
    expect(await balance()).toBe(1000000 - 63100);
    const t = (await me.get('/finance/transactions')).body.items[0];
    expect(t).toMatchObject({ amount: 63100, merchant: 'FRESH MART SUPERMARKET', attachments: [d.document.id] });
    const twin = await upload('receipt.png');
    expect(twin.duplicates).toHaveLength(1);
    expect((await save(twin, {}, 'receipt', { allowDuplicate: true })).body.error.code).toBe('ALREADY_SAVED');
    const scan = await upload('receipt-scan.pdf'); // another file showing the same bill number
    expect(scan.duplicates[0]).toMatchObject({ kind: 'record' }); expect((await save(scan)).body.error.code).toBe('POSSIBLE_DUPLICATE');
    expect(await balance()).toBe(1000000 - 63100);
    await me.del(`/finance/transactions/${t.id}`);
    expect((await save(twin)).status).toBe(200); // after deleting the entry, it can be added again
    expect(await balance()).toBe(1000000 - 63105);
  }, 60_000);
  it('the category can be changed, and each category saves to its module', async () => {
    const saveAs = async (type, values) => {
      const { uploaded } = (await send(me, [['photo.jpg']])).body; await model.ProcessingJob.updateOne({ documentId: uploaded[0].id }, { status: 'done' });
      await (await import('../../src/modules/files/index.js')).setStatus(uploaded[0].id, { status: 'review' });
      const r = await me.post(`/documents/${uploaded[0].id}/save`, { type, values, allowDuplicate: true }); expect(r.status, `${type}: ${JSON.stringify(r.body)}`).toBe(200); return r.body;
    };
    const account = (await me.post('/finance/accounts', { name: 'Payroll', type: 'savings' })).body;
    expect((await saveAs('recipe', { name: 'Dal', ingredients: ['200 g lentils', 'Salt'], steps: ['Boil'] })).savedTo.module).toBe('food');
    expect((await me.get('/food/recipes')).body[0].ingredients).toEqual([{ name: 'lentils', quantity: 200, unit: 'g' }, { name: 'Salt', quantity: null, unit: '' }]);
    const p = await saveAs('skincare', { name: 'Vitamin C serum', price: 59900, expiryDate: '2027-12-31' }); expect((await me.get(`/beauty/products/${p.savedTo.recordId}`)).body).toMatchObject({ price: 59900, photoId: p.id });
    const o = await saveAs('outfit', { name: 'Blue look', occasion: 'work' }); expect((await me.get(`/wardrobe/outfits/${o.savedTo.recordId}`)).body.photoId).toBe(o.id);
    await saveAs('appointment', { title: 'Dentist', date: '2027-01-05', startTime: '17:30' }); expect((await me.get('/calendar?from=2027-01-05&to=2027-01-05')).status).toBe(200);
    expect((await me.get('/tasks?from=2027-01-05&to=2027-01-05')).body[0]).toMatchObject({ title: 'Dentist', kind: 'event', startTime: '17:30' });
    await saveAs('todo', { date: '2027-01-06', items: ['Buy milk', 'Call bank'] }); expect((await me.get('/tasks?from=2027-01-06&to=2027-01-06')).body.map((t) => t.title).sort()).toEqual(['Buy milk', 'Call bank']);
    await saveAs('job', { company: 'Lumen', title: 'Designer', salary: '8 LPA' }); await saveAs('rejection', { company: 'Lumen', title: 'Designer' });
    const lumen = (await me.get('/career/applications?q=Lumen')).body; expect(lumen).toHaveLength(1); expect(lumen[0].status).toBe('rejected');
    await saveAs('assessment', { company: 'Nimbus', name: 'Test', deadline: '2027-01-08' }); expect((await me.get('/career/assessments')).body).toHaveLength(1);
    expect((await saveAs('other', {})).savedTo.recordId).toBeNull();
    const parked = (await send(me, [['photo.jpg']])).body.uploaded[0]; await docs.drain();
    expect((await me.post(`/documents/${parked.id}/save`, { type: 'bank', values: { type: 'income', amount: 8500000, date: '2026-12-01', title: 'Salary', incomeCategoryId: cat('income', 'salary'), accountId: account.id } })).status).toBe(200);
    expect((await me.get('/finance/transactions?type=income')).body.items[0].amount).toBe(8500000);
  }, 60_000);
  it('reject, reopen, reread as another category, and delete', async () => {
    const d = await upload('assessment.pdf'); const url = `/documents/${d.document.id}`;
    expect((await me.get(`${url}/as/interview`)).body).toMatchObject({ type: 'interview', fields: { company: { value: 'Nimbus Systems' } } });
    expect((await me.post(`${url}/reject`)).body.status).toBe('rejected'); expect((await save(d)).status).toBe(409);
    expect((await me.post(`${url}/retry`, { ai: true })).status).toBe(400); // AI is not configured, and says so
    expect((await me.post(`${url}/retry`, {})).status).toBe(202); await docs.drain();
    expect((await me.get(url)).body.document.status).toBe('review');
    expect((await me.del(url)).status).toBe(204); expect((await me.get(url)).status).toBe(404); expect((await me.get(`/files/${d.document.id}/content`)).status).toBe(404);
  });
});
describe('queue', () => {
  it('reports unreadable files, and picks up work left by a crashed worker', async () => {
    const bad = await send(me, [['bad.pdf', Buffer.from('%PDF-1.4\nnonsense\n%%EOF')]]); await docs.drain();
    expect((await me.get(`/documents/${bad.body.uploaded[0].id}`)).body.document).toMatchObject({ status: 'failed', error: expect.stringMatching(/damaged/) });
    const { uploaded: [x] } = (await send(me, [['assessment.pdf']])).body;
    await model.ProcessingJob.updateOne({ documentId: x.id }, { status: 'running', attempts: 1, leaseUntil: new Date(Date.now() + 60_000) }); await docs.drain();
    expect((await me.get(`/documents/${x.id}`)).body.document.status).toBe('uploaded'); // still leased by someone else
    await model.ProcessingJob.updateOne({ documentId: x.id }, { leaseUntil: new Date(Date.now() - 1) });
    await Promise.all([docs.drain(), docs.drain()]);
    expect((await me.get(`/documents/${x.id}`)).body.document.status).toBe('review'); expect((await model.ProcessingJob.findOne({ documentId: x.id })).attempts).toBe(2);
    expect((await me.get('/dashboard')).body.documents.review).toBeGreaterThan(0); expect((await me.get('/search?q=nimbus')).body.some((g) => g.module === 'documents')).toBe(true);
  });
});
describe('optional AI reader (against a local stand-in for the API)', () => {
  it('sends the document, types the reply, drops unknown fields, and rejects early stops', async () => {
    const { aiAvailable, readWithAi } = await import('../../src/modules/documents/ai.js'); expect(aiAvailable()).toBe(false);
    let seen; let stop = 'end_turn';
    const reply = { category: 'receipt', categoryConfidence: 'high', fields: [{ name: 'amount', value: '631.05', confidence: 'high' }, { name: 'date', value: '2026-12-22', confidence: 'medium' }, { name: 'accountId', value: 'x', confidence: 'high' }, { name: 'made_up', value: 'x', confidence: 'high' }, { name: 'paymentMethod', value: 'barter', confidence: 'low' }] };
    const server = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { seen = JSON.parse(b); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: seen.model, content: [{ type: 'text', text: JSON.stringify(reply) }], stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 } })); }); });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    try {
      const client = new Anthropic({ apiKey: 'test-only', baseURL: `http://127.0.0.1:${server.address().port}`, maxRetries: 0 });
      const input = { buffer: file('receipt.png'), mimeType: 'image/png', today: '2026-12-23', client };
      expect(await readWithAi(input)).toEqual({ type: 'receipt', typeConfidence: 0.9, fields: { amount: { value: 63105, confidence: 0.9 }, date: { value: '2026-12-22', confidence: 0.65 } } });
      expect(seen).toMatchObject({ model: 'claude-opus-5-6', output_config: { effort: 'low', format: { type: 'json_schema' } } }); expect(seen.messages[0].content[0]).toMatchObject({ type: 'image', source: { media_type: 'image/png' } });
      stop = 'refusal'; await expect(readWithAi(input)).rejects.toThrow(/stopped early/);
    } finally { server.close(); }
  });
});
