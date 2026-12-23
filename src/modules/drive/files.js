import { AppError, badRequest } from '../../shared/errors.js';
import { FOLDER, GOOGLE, KINDS, UPLOAD_TYPES, extensionOf, kindOf } from '../../shared/file-kinds.js';
import { call, connection } from './service.js';

const FIELDS = 'id,name,mimeType,size,quotaBytesUsed,createdTime,modifiedTime,viewedByMeTime,starred,trashed,ownedByMe,parents,webViewLink,description,owners(displayName),shared,capabilities(canRename,canMoveItemWithinDrive,canCopy,canTrash,canUntrash,canDelete,canDownload,canEdit)';
const ANY = { supportsAllDrives: true };
const isGoogle = (m) => m.startsWith(GOOGLE);
/** What Google's own documents turn into when they are downloaded. */
const OFFICE = { [`${GOOGLE}document`]: ['docx', UPLOAD_TYPES.docx], [`${GOOGLE}spreadsheet`]: ['xlsx', UPLOAD_TYPES.xlsx], [`${GOOGLE}presentation`]: ['pptx', UPLOAD_TYPES.pptx], [`${GOOGLE}drawing`]: ['pdf', UPLOAD_TYPES.pdf] };

/** The same shape as a LifeOS file. `can` lists only what Google and the chosen access both allow. */
function toItem(f, access) {
  const write = access === 'write'; const c = f.capabilities ?? {}; const isFolder = f.mimeType === FOLDER;
  const download = !isFolder && !!c.canDownload && (!isGoogle(f.mimeType) || !!OFFICE[f.mimeType]);
  return {
    id: f.id, source: 'google_drive', name: f.name, mimeType: f.mimeType, extension: extensionOf(f.name), kind: kindOf(f.mimeType), isFolder,
    size: f.size === undefined ? null : Number(f.size), sortSize: Number(f.quotaBytesUsed ?? f.size ?? 0), createdAt: f.createdTime, modifiedAt: f.modifiedTime, openedAt: f.viewedByMeTime ?? null,
    starred: !!f.starred, trashed: !!f.trashed, folderId: f.parents?.[0] ?? null, webViewLink: f.webViewLink ?? null, description: f.description ?? '', owner: f.ownedByMe ? null : f.owners?.[0]?.displayName ?? null, shared: !!f.shared,
    can: {
      download, import: download, star: write && !f.trashed, rename: write && !!c.canRename && !f.trashed, move: write && !!c.canMoveItemWithinDrive && !!f.parents?.length && !f.trashed, copy: write && !!c.canCopy && !isFolder && !f.trashed,
      trash: write && !!c.canTrash && !f.trashed, restore: write && !!c.canUntrash && !!f.trashed, delete: write && !!c.canDelete && !!f.trashed,
    },
  };
}
const quote = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const kindQuery = (k) => [...(k.types ?? []).map((t) => `mimeType = ${quote(t)}`), ...(k.prefixes ?? []).map((p) => `mimeType contains ${quote(p)}`)].join(' or ');
function search({ view, kind, q, folderId, from, to, foldersOnly }) {
  const and = [`trashed = ${view === 'trash'}`];
  if (folderId) and.push(`${quote(folderId)} in parents`);
  else if (foldersOnly) and.push("'root' in parents");
  if (view === 'shared') and.push('sharedWithMe = true');
  else if (view === 'trash') and.push("'me' in owners");
  else if (!folderId && !q && !foldersOnly && !['recent', 'starred'].includes(view)) and.push("'me' in owners"); // other people's files are under Shared with me, and in search
  if (view === 'starred') and.push('starred = true');
  if (foldersOnly) and.push(`mimeType = ${quote(FOLDER)}`);
  else if (!folderId && !['shared', 'trash', 'starred'].includes(view)) and.push(`mimeType != ${quote(FOLDER)}`);
  if (kind === 'other') and.push(`not (${Object.values(KINDS).map(kindQuery).filter(Boolean).join(' or ')})`, `mimeType != ${quote(FOLDER)}`);
  else if (kind) and.push(`(${kindQuery(KINDS[kind])})`);
  if (q) and.push(`name contains ${quote(q)}`);
  if (from) and.push(`createdTime >= ${quote(from.toISOString())}`);
  if (to) and.push(`createdTime < ${quote(to.toISOString())}`);
  return and.join(' and ');
}
const ORDER = { name: 'name_natural', modified: 'modifiedTime', size: 'quotaBytesUsed', created: 'createdTime', opened: 'viewedByMeTime' };
export const PAGE = 50;
/** One page of Drive files in Google's own order. `folderId` is a Drive folder id or "root". */
export async function page(userId, { sort, dir, token, ...filter }) {
  const { access } = await connection(userId);
  const orderBy = `${filter.folderId ? 'folder,' : ''}${ORDER[sort]}${dir === 'desc' ? ' desc' : ''}`;
  const r = await call(userId, '/files', { query: { ...ANY, includeItemsFromAllDrives: true, spaces: 'drive', pageSize: PAGE, pageToken: token, q: search(filter), orderBy, fields: `nextPageToken,files(${FIELDS})` } });
  return { items: (r.files ?? []).map((f) => toItem(f, access)), next: r.nextPageToken ?? null };
}
const at = (id) => `/files/${encodeURIComponent(id)}`;
export async function get(userId, id) { const { access } = await connection(userId); return toItem(await call(userId, at(id), { query: { ...ANY, fields: FIELDS } }), access); }
async function assertCan(userId, id, action) {
  const item = await get(userId, id);
  if (item.can[action]) return item;
  const { access } = await connection(userId);
  throw access === 'write' ? new AppError(403, 'DRIVE_FORBIDDEN', "Your Google account isn't allowed to do that to this file") : new AppError(403, 'DRIVE_READ_ONLY', 'LifeOS may only view your Google Drive. Allow changes in My Files settings first.');
}
const change = async (userId, id, body, query) => { await call(userId, at(id), { method: 'PATCH', query: { ...ANY, ...query, fields: 'id' }, body }); return get(userId, id); };
export async function update(userId, id, { name, starred, folderId }) {
  if (name !== undefined) await assertCan(userId, id, 'rename');
  if (starred !== undefined) await assertCan(userId, id, 'star');
  const item = folderId === undefined ? null : await assertCan(userId, id, 'move');
  if (folderId === id) throw badRequest("A folder can't be moved into itself");
  return change(userId, id, { ...(name !== undefined && { name }), ...(starred !== undefined && { starred }) }, item ? { addParents: folderId ?? 'root', removeParents: item.folderId } : {});
}
export async function copy(userId, id) {
  const item = await assertCan(userId, id, 'copy');
  const made = await call(userId, `${at(id)}/copy`, { method: 'POST', query: { ...ANY, fields: 'id' }, body: { name: `Copy of ${item.name}` } });
  return get(userId, made.id);
}
export async function trash(userId, id) { await assertCan(userId, id, 'trash'); return change(userId, id, { trashed: true }); }
export async function restore(userId, id) { await assertCan(userId, id, 'restore'); return change(userId, id, { trashed: false }); }
export async function remove(userId, id) { const item = await assertCan(userId, id, 'delete'); await call(userId, at(id), { method: 'DELETE', query: ANY }); return item; }
/** The contents, straight from Google. Its own documents are converted: to PDF for viewing, or to an Office file. */
export async function open(userId, id, { as = 'pdf' } = {}) {
  const item = await assertCan(userId, id, 'download');
  const office = OFFICE[item.mimeType];
  if (!office) {
    const res = await call(userId, at(id), { raw: true, query: { ...ANY, alt: 'media' } });
    return { name: item.name, mimeType: item.mimeType, size: item.size, body: res.body };
  }
  const [extension, mimeType] = as === 'office' ? office : ['pdf', UPLOAD_TYPES.pdf];
  const res = await call(userId, `${at(id)}/export`, { raw: true, query: { mimeType } });
  return { name: `${item.name}.${extension}`, mimeType, size: null, body: res.body };
}
/** From My Drive down to this folder. */
export async function path(userId, id) {
  const out = [];
  for (let next = id; next && out.length < 25;) {
    const f = await call(userId, at(next), { query: { ...ANY, fields: 'id,name,parents' } });
    out.unshift({ id: f.id, name: f.name }); next = f.parents?.[0];
  }
  return out;
}
const MOST = 20;
/** Counts by listing ids, a thousand at a time, so it runs only when asked for. */
export async function count(userId) {
  let files = 0; let token;
  for (let i = 0; i < MOST; i += 1) {
    const r = await call(userId, '/files', { query: { pageSize: 1000, pageToken: token, spaces: 'drive', q: `trashed = false and 'me' in owners and mimeType != ${quote(FOLDER)}`, fields: 'nextPageToken,files(id)' } });
    files += r.files?.length ?? 0; token = r.nextPageToken;
    if (!token) return { files, complete: true };
  }
  return { files, complete: false };
}
