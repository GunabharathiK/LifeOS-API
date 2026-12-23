import { Router } from 'express';
import sharp from 'sharp';
import { env } from '../../config/env.js';
import { addDays, instantOf } from '../../shared/dates.js';
import { UPLOAD_TYPES } from '../../shared/file-kinds.js';
import { idParams, parsePatch, validate } from '../../shared/validation.js';
import { driveFiles } from '../drive/index.js';
import * as folders from './folders.js';
import * as items from './items.js';
import * as library from './library.js';
import { scanning } from './scan.js';
import * as s from './schemas.js';
import { sendFile } from './send.js';
import * as files from './service.js';
import { limit, receiveFiles, receiveOne } from './upload.js';
import * as uploads from './uploads.js';

export const router = Router();
const body = (schema) => validate({ body: schema });
const withId = (more) => validate({ params: idParams, ...more });
const none = (res) => res.status(204).end();
const modulesOf = (req) => req.app.locals.modules;

// ---- My Files: what is stored where
router.get('/settings', (_req, res) => res.json({ maxMb: env.FILES_MAX_MB, quotaMb: env.FILES_QUOTA_MB || null, types: Object.keys(UPLOAD_TYPES), storage: env.FILES_STORAGE, scanning: scanning() }));
router.get('/overview', async (req, res) => res.json(await library.overview(req.user.id)));
router.get('/tags', async (req, res) => res.json(await library.tags(req.user.id)));

// ---- Files in both places, addressed as /items/lifeos/<id> or /items/google_drive/<Drive id>
router.get('/items', validate({ query: s.listQuery }), async (req, res) => {
  const { from, to, ...q } = req.valid.query; const midnight = (d) => instantOf(d, '00:00', req.user.timezone);
  res.json(await items.list(req.user.id, { ...q, ...(from && { from: midnight(from) }), ...(to && { to: midnight(addDays(to, 1)) }) }));
});
const item = '/items/:source/:id'; const params = validate({ params: s.itemParams });
const act = (fn) => async (req, res) => { const { source, id } = req.valid.params; res.json(await fn(req.user.id, source, id, modulesOf(req))); };
router.get(item, params, act(items.detail));
router.patch(item, params, async (req, res) => { const { source, id } = req.valid.params; await items.update(req.user.id, source, id, s.itemPatch[source].parse(req.body ?? {})); res.json(await items.detail(req.user.id, source, id, modulesOf(req))); });
router.post(`${item}/copy`, params, act(items.copy));
router.post(`${item}/trash`, params, act(items.trash));
router.post(`${item}/restore`, params, act(items.restore));
router.delete(item, params, async (req, res) => { const { source, id } = req.valid.params; await items.remove(req.user.id, source, id, modulesOf(req)); none(res); });
router.get(`${item}/preview`, params, act(items.preview));
router.get(`${item}/content`, params, validate({ query: s.contentQuery }), async (req, res) => {
  const { source, id } = req.valid.params; const { download, as = download ? 'office' : 'pdf' } = req.valid.query;
  await sendFile(res, await items.open(req.user.id, source, id, { as }), { download });
});
router.get('/:id/thumbnail', withId(), async (req, res) => {
  const { id } = req.valid.params; const doc = await files.get(req.user.id, id);
  if (doc.provider === 'google_drive' || !doc.mimeType.startsWith('image/')) return none(res);
  const picture = await sharp(await files.readContent(req.user.id, id), { limitInputPixels: 50_000_000 }).rotate().resize(480, 360, { fit: 'cover' }).webp({ quality: 76 }).toBuffer();
  res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' }).send(picture);
});
router.delete('/trash', async (req, res) => res.json(await items.emptyTrash(req.user.id, modulesOf(req))));
router.post('/import', limit(30, 'imports'), body(s.importBody), async (req, res) => res.status(201).json(await items.importDrive(req.user.id, req.valid.body)));
router.post('/references', body(s.referenceBody), async (req, res) => res.status(201).json(await items.reference(req.user.id, req.valid.body.id)));

// ---- Uploading: announce the file, send its content, or cancel
router.get('/uploads', async (req, res) => res.json(await uploads.history(req.user.id)));
router.post('/uploads', limit(120), body(s.uploadBody), async (req, res) => res.status(201).json(await uploads.begin(req.user.id, req.valid.body)));
router.put('/uploads/:id/content', withId({ query: s.uploadQuery }), receiveOne, async (req, res) => res.status(201).json(await uploads.receive(req.user.id, req.valid.params.id, req.file, { ...req.valid.query, stopped: () => res.destroyed })));
router.post('/uploads/:id/cancel', withId(), async (req, res) => res.json(await uploads.cancel(req.user.id, req.valid.params.id)));

// ---- Folders, for LifeOS files only. Google Drive keeps its own.
router.get('/folders', async (req, res) => res.json(await folders.list(req.user.id)));
router.post('/folders', body(s.folderBody), async (req, res) => res.status(201).json(await folders.create(req.user.id, req.valid.body)));
router.post('/folders/suggested', async (req, res) => res.json(await folders.addSuggested(req.user.id)));
router.patch('/folders/:id', withId(), async (req, res) => res.json(await folders.update(req.user.id, req.valid.params.id, parsePatch(s.folderPatch, req.body))));
router.delete('/folders/:id', withId(), async (req, res) => res.json(await folders.remove(req.user.id, req.valid.params.id)));

// ---- Attachments in any module, by reference id. The file may be in LifeOS or in Google Drive.
router.post('/', receiveFiles, async (req, res) => {
  const out = [];
  for (const f of req.files) out.push(await files.store(req.user.id, { buffer: f.buffer, originalName: f.originalname }));
  res.status(201).json(out);
});
router.get('/:id', withId(), async (req, res) => { const doc = await files.get(req.user.id, req.valid.params.id); res.json({ ...doc.toJSON(), name: files.nameOf(doc) }); });
router.get('/:id/content', withId(), async (req, res) => {
  const { id } = req.valid.params; const doc = await files.get(req.user.id, id);
  await sendFile(res, doc.provider === 'google_drive' ? await driveFiles.open(req.user.id, doc.providerFileId) : { name: files.nameOf(doc), mimeType: doc.mimeType, size: doc.size, body: await files.streamContent(req.user.id, id) });
});
