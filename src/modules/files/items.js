import { env } from '../../config/env.js';
import { AppError, badRequest, conflict } from '../../shared/errors.js';
import { KIND_NAMES } from '../../shared/file-kinds.js';
import * as activity from '../activity/index.js';
import { connection, driveFiles } from '../drive/index.js';
import * as folders from './folders.js';
import * as library from './library.js';
import { UploadedDocument } from './model.js';
import { PREVIEW_LIMIT, previewOf } from './preview.js';
import * as files from './service.js';
import { findTwin } from './uploads.js';

/** One set of actions over both places files live. Every provider offers get, update, copy, trash, restore, remove and open. */
const providers = { lifeos: library, google_drive: driveFiles };
const NOTED = { rename: 'Renamed', move: 'Moved', copy: 'Copied', trash: 'Moved to Google Drive trash:', restore: 'Restored in Google Drive:', remove: 'Permanently deleted from Google Drive:' };
const note = (userId, source, action, item) => source === 'google_drive' && activity.record(userId, { module: 'files', action: `drive.${action}`, summary: `${NOTED[action]} “${item.name}”${['rename', 'move', 'copy'].includes(action) ? ' in Google Drive' : ''}` });

// ---- Listing both places as one, in order
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const KEYS = { modified: 'modifiedAt', created: 'createdAt', opened: 'openedAt', size: 'sortSize' };
function compare(sort, dir) {
  const sign = dir === 'desc' ? -1 : 1;
  if (sort === 'name') return (a, b) => sign * collator.compare(a.name, b.name);
  const n = (x) => { const v = x[KEYS[sort]]; return typeof v === 'number' ? v : new Date(v ?? 0).getTime(); };
  return (a, b) => sign * (n(a) - n(b));
}
/** Hands out items one by one from pages, and says where it stopped so the next request can go on from there. */
function reader(load, start) {
  let at = { ...start }; let buffer = null; let more = null;
  const fill = async () => {
    if (at.end) return;
    if (!buffer) { const r = await load(at); buffer = r.items; more = r.next; }
    while (at.o >= buffer.length && more) { at = { t: more, o: 0 }; const r = await load(at); buffer = r.items; more = r.next; }
    if (at.o >= buffer.length) at = { end: true };
  };
  return { peek: async () => { await fill(); return at.end ? null : buffer[at.o]; }, take: () => { at.o += 1; }, position: () => at };
}
const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function decode(cursor) {
  try {
    const c = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    const place = (p) => { if (p.end === true) return { end: true }; if (!Number.isInteger(p.o) || p.o < 0 || (p.t != null && !['string', 'number'].includes(typeof p.t))) throw new Error('bad'); return { t: p.t ?? null, o: p.o }; };
    if (!Number.isInteger(c.k) || c.k < 0 || c.k >= KIND_NAMES.length) throw new Error('bad');
    return { k: c.k, l: place(c.l), d: place(c.d) };
  } catch { throw badRequest('This list has changed. Reload it.'); }
}
const FIRST = { t: null, o: 0 };
export async function list(userId, { source, cursor, limit, sort, dir, ...filter }) {
  const from = cursor ? decode(cursor) : { k: 0, l: FIRST, d: FIRST };
  const sources = {};
  // Tags and categories exist only on LifeOS files, and a folder belongs to one place.
  const local = source !== 'google_drive' && filter.view !== 'shared' && !(source === 'all' && filter.view === 'trash');
  let remote = source === 'google_drive';
  if (source === 'all' && !filter.tag && !filter.category && !filter.folderId && filter.view !== 'trash') {
    sources.google_drive = { state: (await connection(userId)).state };
    remote = sources.google_drive.state === 'connected';
  }
  const byType = sort === 'type'; const order = byType ? { sort: 'name', dir: 'asc' } : { sort, dir };
  const kinds = byType ? (dir === 'desc' ? [...KIND_NAMES].reverse() : KIND_NAMES) : [filter.kind];
  const first = compare(order.sort, order.dir);
  const items = [];
  for (let k = byType ? from.k : 0; k < kinds.length; k += 1) {
    const start = k === from.k ? from : { l: FIRST, d: FIRST };
    if (byType && filter.kind && kinds[k] !== filter.kind) continue;
    const query = { ...filter, ...order, kind: kinds[k] };
    const mine = reader(async ({ t }) => { const skip = Number(t ?? 0); const rows = await library.rows(userId, { ...query, skip, limit: limit + 1 }); return { items: rows.slice(0, limit), next: rows.length > limit ? skip + limit : null }; }, local ? start.l : { end: true });
    const theirs = reader(({ t }) => driveFiles.page(userId, { ...query, token: t }), remote ? start.d : { end: true });
    const peekDrive = async () => {
      if (!remote) return null;
      try { return await theirs.peek(); }
      catch (err) {
        // LifeOS files still show when Google can't be reached. Halfway through a list, leaving some out silently would mislead.
        if (source === 'google_drive' || cursor || items.length || !(err instanceof AppError)) throw err;
        sources.google_drive = { state: 'error', message: err.message }; remote = false; return null;
      }
    };
    const position = () => encode({ k, l: mine.position(), d: remote ? theirs.position() : { end: true } });
    for (;;) {
      const [a, b] = await Promise.all([mine.peek(), peekDrive()]);
      if (!a && !b) break;
      if (items.length >= limit) return { items, next: position(), sources };
      const useMine = a && (!b || first(a, b) <= 0);
      items.push(useMine ? a : b); (useMine ? mine : theirs).take();
    }
  }
  return { items, next: null, sources };
}

// ---- One file
/** Records in other modules that use this file. Each module answers for itself (fileUses in its module.js). */
export async function usesOf(userId, source, id, modules) {
  const ref = source === 'lifeos' ? id : (await UploadedDocument.findOne({ userId, providerFileId: id }).select('_id'))?.id;
  return ref ? (await Promise.all(modules.filter((m) => m.fileUses).map(async (m) => (await m.fileUses(userId, ref)).map((u) => ({ module: m.name, ...u }))))).flat() : [];
}
export async function detail(userId, source, id, modules) {
  const [item, uses] = await Promise.all([providers[source].get(userId, id), usesOf(userId, source, id, modules)]);
  return { ...item, uses };
}
export async function update(userId, source, id, patch) {
  const item = await providers[source].update(userId, id, patch);
  if (patch.name !== undefined) await note(userId, source, 'rename', item);
  if (patch.folderId !== undefined) await note(userId, source, 'move', item);
  return item;
}
const simple = (action) => async (userId, source, id) => { const item = await providers[source][action](userId, id); await note(userId, source, action, item); return item; };
export const copy = simple('copy');
export const trash = simple('trash');
export const restore = simple('restore');
export async function remove(userId, source, id, modules) {
  const uses = source === 'lifeos' ? await usesOf(userId, source, id, modules) : [];
  if (uses.length) throw conflict('IN_USE', `This file is still used by “${uses[0].label}”${uses.length > 1 ? ` and ${uses.length - 1} more` : ''}. Remove it there first.`, { uses });
  await simple('remove')(userId, source, id);
}
export async function emptyTrash(userId, modules) {
  let deleted = 0; let kept = 0;
  for (const id of await library.trashedIds(userId)) {
    if ((await usesOf(userId, 'lifeos', id, modules)).length) kept += 1;
    else { await library.remove(userId, id); deleted += 1; }
  }
  return { deleted, kept };
}
export const open = (userId, source, id, options) => providers[source].open(userId, id, options);
export async function preview(userId, source, id) {
  const item = await providers[source].get(userId, id);
  if (source === 'lifeos') await library.markOpened(userId, id);
  if (!item.can.download) return { type: 'none', reason: item.isFolder ? 'This is a folder.' : "Google doesn't allow this file to be shown here." };
  const result = await previewOf(item, async () => {
    const buffer = await library.readBody((await open(userId, source, id)).body, PREVIEW_LIMIT);
    if (!buffer) throw new AppError(413, 'TOO_LARGE', 'This file is too large to preview');
    return buffer;
  });
  return result;
}
/** Copies one Drive file into LifeOS, only when asked. The original stays in Google Drive. */
export async function importDrive(userId, { id, folderId = null, allowDuplicate }) {
  if (folderId) await folders.get(userId, folderId);
  const { name, body } = await driveFiles.open(userId, id, { as: 'office' });
  const buffer = await library.readBody(body, env.FILES_MAX_MB * 1024 * 1024);
  if (!buffer) throw new AppError(413, 'TOO_LARGE', `${name} is larger than ${env.FILES_MAX_MB} MB`);
  const twin = !allowDuplicate && (await findTwin(userId, files.sha256Of(buffer)));
  if (twin) throw conflict('DUPLICATE_FILE', `You already have this exact file in LifeOS, as “${files.nameOf(twin)}”.`, { id: twin.id, name: files.nameOf(twin) });
  const doc = await files.store(userId, { buffer, originalName: name, purpose: 'library', more: { inLibrary: true, folderId } });
  await activity.record(userId, { module: 'files', action: 'file.imported', recordId: doc.id, summary: `Copied “${name}” from Google Drive into LifeOS` });
  return library.get(userId, doc.id);
}
/** A pointer to a Drive file, so other modules can attach it. One per file, and nothing is downloaded. */
export async function reference(userId, driveId) {
  const item = await driveFiles.get(userId, driveId);
  if (item.isFolder) throw badRequest("A folder can't be attached. Choose a file.");
  return UploadedDocument.findOneAndUpdate({ userId, providerFileId: driveId }, { $set: { originalName: item.name, mimeType: item.mimeType, size: item.size ?? 0 }, $setOnInsert: { provider: 'google_drive', purpose: 'reference' } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
}
