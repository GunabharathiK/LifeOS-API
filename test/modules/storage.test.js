import http from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { signIn, useApp } from '../support/helpers.js';

// A stand-in for an S3-compatible bucket such as Cloudflare R2. It refuses unsigned requests, as a private bucket does.
const objects = new Map(); let types = [];
const server = http.createServer(async (req, res) => {
  const parts = []; for await (const c of req) parts.push(c);
  if (!/^AWS4-HMAC-SHA256 Credential=key-id\//.test(req.headers.authorization ?? '')) { res.writeHead(403); return res.end(); }
  const key = new URL(req.url, 'http://x').pathname;
  if (req.method === 'PUT') { objects.set(key, Buffer.concat(parts)); types.push(req.headers['x-amz-acl']); return res.end(); }
  if (req.method === 'DELETE') { objects.delete(key); res.writeHead(204); return res.end(); }
  if (!objects.has(key)) { res.writeHead(404, { 'content-type': 'application/xml' }); return res.end('<Error><Code>NoSuchKey</Code></Error>'); }
  res.writeHead(200, { 'content-length': objects.get(key).length }); return res.end(objects.get(key));
});
await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
Object.assign(process.env, { FILES_STORAGE: 's3', S3_ENDPOINT: `http://127.0.0.1:${server.address().port}`, S3_BUCKET: 'private', S3_ACCESS_KEY_ID: 'key-id', S3_SECRET_ACCESS_KEY: 'secret', S3_FORCE_PATH_STYLE: 'true' });
const ctx = useApp(); let me;
beforeAll(async () => { me = await signIn(ctx); });
afterAll(() => { server.closeAllConnections(); server.close(); });

it('keeps contents in a private bucket, reads them back, and removes them', async () => {
  const job = (await me.post('/files/uploads', { name: 'a.txt', size: 5 })).body;
  const f = (await request(ctx.app).put(`/api/files/uploads/${job.id}/content`).set('Cookie', me.cookie).set('X-Requested-With', 'mlo').attach('file', Buffer.from('hello'), 'a.txt')).body;
  expect(f.storage).toBe('s3'); const [[key, data]] = [...objects]; expect(key).toMatch(new RegExp(`^/private/${me.user.id}/[a-f\\d-]{36}$`)); expect(data.toString()).toBe('hello'); expect(types).toEqual([undefined]);
  expect((await fetch(`${process.env.S3_ENDPOINT}${key}`)).status).toBe(403);
  expect((await me.get(`/files/items/lifeos/${f.id}/content`)).text).toBe('hello');
  const kept = objects.get(key); objects.delete(key); expect((await me.get(`/files/items/lifeos/${f.id}/content`)).status).toBe(404); objects.set(key, kept);
  await me.post(`/files/items/lifeos/${f.id}/trash`); expect((await me.del(`/files/items/lifeos/${f.id}`)).status).toBe(204); expect(objects.size).toBe(0);
});
it('still reads files saved on local disk before the change', async () => {
  const { put } = await import('../../src/modules/files/storage/local.js'); const { UploadedDocument } = await import('../../src/modules/files/model.js');
  const storageKey = `${me.user.id}/11111111-1111-4111-8111-111111111111`; await put(storageKey, Buffer.from('before'));
  const { insertedId } = await UploadedDocument.collection.insertOne({ userId: me.user._id, purpose: 'attachment', originalName: 'old.txt', mimeType: 'text/plain', size: 6, sha256: 'x', storageKey, status: 'stored', createdAt: new Date(), updatedAt: new Date() }); // as an earlier version saved it
  expect((await me.get(`/files/${insertedId}/content`)).text).toBe('before'); expect((await me.get('/files/items')).body.items.map((i) => i.name)).toEqual(['old.txt']);
});
