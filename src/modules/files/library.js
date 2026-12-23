import { Readable } from 'node:stream';
import { env } from '../../config/env.js';
import { conflict, notFound } from '../../shared/errors.js';
import { KINDS, extensionOf, kindOf } from '../../shared/file-kinds.js';
import { contains } from '../../shared/validation.js';
import * as activity from '../activity/index.js';
import * as folders from './folders.js';
import { FileFolder, UploadedDocument } from './model.js';
import * as files from './service.js';
import { nameOf } from './service.js';

/** Files stored in LifeOS, as My Files shows them: uploads made here, and those added in other modules. */
const STORED = { provider: { $ne: 'google_drive' } };
const owner = (userId) => new UploadedDocument.base.Types.ObjectId(String(userId));
const READING = ['uploaded', 'processing'];
const SCANNABLE = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const log = (userId, action, doc, summary) => activity.record(userId, { module: 'files', action, recordId: String(doc._id ?? doc.id), summary });

const SUGGESTIONS = [
  ['career', /\b(resume|résumé|cv|cover letter|offer|interview|job|appointment letter|experience letter|relieving|joining)\b/], ['education', /\b(certificate|marksheet|mark sheet|degree|diploma|transcript|course|exam|school|college|university)\b/],
  ['finance', /\b(invoice|bill|receipt|statement|bank|tax|itr|form 16|salary|payslip|pay slip|loan|insurance|policy|gst)\b/], ['health', /\b(medical|prescription|lab|blood|report card health|hospital|doctor|vaccin\w*|scan report|x-?ray)\b/],
  ['personal', /\b(passport|aadhaar|aadhar|pan card|licen[cs]e|voter|visa|birth|marriage|identity|id card)\b/], ['shopping', /\b(order|warranty|purchase|delivery|coupon)\b/],
];
/** A guess from the name and type. It is only ever offered, never applied. */
export function suggestCategory(name, mimeType) {
  const words = name.toLowerCase().replace(/\.[a-z\d]+$/, '').replace(/[_\-.()]+/g, ' ');
  return SUGGESTIONS.find(([, re]) => re.test(words))?.[0] ?? (mimeType.startsWith('image/') ? 'images' : null);
}
export function toItem(d) {
  const trashed = !!d.trashedAt; const busy = READING.includes(d.status); const name = nameOf(d);
  return {
    id: String(d._id), source: 'lifeos', name, mimeType: d.mimeType, extension: extensionOf(name), kind: kindOf(d.mimeType), isFolder: false, size: d.size, sortSize: d.size,
    createdAt: d.createdAt, modifiedAt: d.updatedAt, openedAt: d.lastOpenedAt ?? null, starred: !!d.isStarred, trashed, trashedAt: d.trashedAt ?? null, folderId: d.folderId ? String(d.folderId) : null,
    tags: d.tags ?? [], category: d.category ?? null, webViewLink: null, owner: null,
    can: { download: true, import: false, star: !trashed, rename: !trashed, move: !trashed, copy: !trashed, trash: !trashed && !busy, restore: trashed, delete: trashed, edit: !trashed, scan: !trashed && !busy && SCANNABLE.includes(d.mimeType) },
  };
}
const kindFilter = (kind) => {
  const match = (k) => [...(k.types ? [{ mimeType: { $in: k.types } }] : []), ...(k.prefixes ?? []).map((p) => ({ mimeType: new RegExp(`^${p}`) }))];
  return kind === 'other' ? { $nor: Object.values(KINDS).flatMap(match) } : { $or: match(KINDS[kind]) };
};
const SORT = { name: 'name', modified: 'updatedAt', size: 'size', created: 'createdAt', opened: 'lastOpenedAt' };
export async function rows(userId, { purpose, view, kind, q, folderId, from, to, tag, category, sort, dir, skip, limit }) {
  const where = { ...STORED, userId: owner(userId), trashedAt: view === 'trash' ? { $ne: null } : null };
  if (purpose) where.purpose = purpose;
  if (view === 'starred') where.isStarred = true;
  if (view === 'recent') where.lastOpenedAt = { $ne: null };
  if (folderId === 'root') where.folderId = null;
  else if (folderId) where.folderId = { $in: (q ? await folders.within(userId, folderId) : [folderId]).map(owner) }; // a search also looks in the folders below
  if (from || to) where.createdAt = { ...(from && { $gte: from }), ...(to && { $lt: to }) };
  if (tag) where.tags = tag;
  if (category) where.category = category;
  if (kind) where.$and = [kindFilter(kind)];
  const by = dir === 'desc' ? -1 : 1;
  return (await UploadedDocument.aggregate([
    { $match: where }, { $set: { name: { $ifNull: ['$name', '$originalName'] } } }, ...(q ? [{ $match: { $or: [{ name: contains(q) }, { tags: contains(q) }, { description: contains(q) }] } }] : []),
    { $sort: { [SORT[sort]]: by, _id: by } }, { $skip: skip }, { $limit: limit }, { $project: { storageKey: 0 } },
  ]).collation({ locale: 'en', numericOrdering: true })).map(toItem);
}
async function find(userId, id) {
  const doc = await files.get(userId, id);
  if (doc.provider === 'google_drive') throw notFound('File');
  return doc;
}
export async function get(userId, id) {
  const d = await find(userId, id);
  const twins = await UploadedDocument.find({ ...STORED, userId, sha256: d.sha256, _id: { $ne: d._id }, trashedAt: null }).limit(5);
  return {
    ...toItem(d), description: d.description, uploadedName: d.originalName, checksum: d.sha256, storage: d.storage, uploadStatus: d.status, suggestedCategory: d.category ? null : suggestCategory(nameOf(d), d.mimeType),
    readLink: d.purpose === 'document' ? `/upload/${d.id}` : null, duplicates: twins.map((t) => ({ id: t.id, name: nameOf(t) })),
  };
}
export async function update(userId, id, { name, starred, ...patch }) {
  const d = await find(userId, id);
  if (d.trashedAt) throw conflict('IN_TRASH', 'Restore this file first');
  if (patch.folderId) await folders.get(userId, patch.folderId);
  const onlyStar = starred !== undefined && name === undefined && !Object.keys(patch).length;
  const before = nameOf(d);
  if (name !== undefined) {
    const extension = extensionOf(before); // the type is part of the name, so it can't be lost by renaming
    d.name = files.cleanName(extension && extensionOf(name) !== extension ? `${name}.${extension}` : name);
  }
  if (starred !== undefined) d.isStarred = starred;
  const moved = patch.folderId !== undefined && String(patch.folderId) !== String(d.folderId);
  d.set(patch);
  if (!onlyStar) d.inLibrary = true;
  await d.save({ timestamps: !onlyStar });
  if (nameOf(d) !== before) await log(userId, 'file.renamed', d, `Renamed “${before}” to “${nameOf(d)}”`);
  if (moved) await log(userId, 'file.moved', d, `Moved “${nameOf(d)}” to ${d.folderId ? `“${(await FileFolder.findById(d.folderId)).name}”` : 'the top level'}`);
  return get(userId, id);
}
export async function copy(userId, id) {
  const d = await find(userId, id);
  const name = `Copy of ${nameOf(d)}`;
  const made = await files.store(userId, { buffer: await files.readContent(userId, id), originalName: name, purpose: 'library', more: { inLibrary: true, folderId: d.folderId, tags: d.tags, description: d.description, category: d.category } });
  await log(userId, 'file.copied', made, `Copied “${nameOf(d)}”`);
  return get(userId, made.id);
}
export async function trash(userId, id) {
  const d = await UploadedDocument.findOneAndUpdate({ ...STORED, _id: id, userId, trashedAt: null, status: { $nin: READING } }, { trashedAt: new Date() }, { returnDocument: 'after', timestamps: false });
  if (!d) { if ((await find(userId, id)).trashedAt) return get(userId, id); throw conflict('BUSY', 'Smart Upload is reading this file. Try again in a moment.'); }
  await log(userId, 'file.trashed', d, `Moved “${nameOf(d)}” to the trash`);
  return get(userId, id);
}
/** Goes back to its folder, or to the top level if that folder has been deleted. */
export async function restore(userId, id) {
  const d = await find(userId, id);
  const folderId = d.folderId && (await FileFolder.exists({ _id: d.folderId, userId })) ? d.folderId : null;
  await UploadedDocument.updateOne({ _id: d._id }, { trashedAt: null, folderId }, { timestamps: false });
  await log(userId, 'file.restored', d, `Restored “${nameOf(d)}”`);
  return get(userId, id);
}
export async function remove(userId, id) {
  const d = await find(userId, id);
  if (!d.trashedAt) throw conflict('NOT_IN_TRASH', 'Move the file to the trash first');
  await files.remove(userId, id);
  await log(userId, 'file.deleted', d, `Permanently deleted “${nameOf(d)}”`);
  return toItem(d);
}
export const trashedIds = async (userId) => (await UploadedDocument.find({ ...STORED, userId, trashedAt: { $ne: null } }).select('_id')).map((d) => d.id);
export async function open(userId, id) {
  const d = await find(userId, id);
  return { name: nameOf(d), mimeType: d.mimeType, size: d.size, body: await files.streamContent(userId, id) };
}
/** Opening a file isn't a change to it, so its modified date stays. */
export const markOpened = (userId, id) => UploadedDocument.updateOne({ ...STORED, _id: id, userId }, { lastOpenedAt: new Date() }, { timestamps: false });
export async function readBody(body, max) {
  const parts = []; let size = 0;
  for await (const chunk of body instanceof Readable ? body : Readable.fromWeb(body)) { size += chunk.length; if (size > max) return null; parts.push(chunk); }
  return Buffer.concat(parts);
}
export const tags = (userId) => UploadedDocument.distinct('tags', { ...STORED, userId, trashedAt: null });

export async function overview(userId) {
  const live = { ...STORED, userId: owner(userId), trashedAt: null };
  const [byType, [trashSum], byCategory, folderCount, starred, largest, uploaded, opened, starredFiles, twins] = await Promise.all([
    UploadedDocument.aggregate([{ $match: live }, { $group: { _id: '$mimeType', files: { $sum: 1 }, bytes: { $sum: '$size' } } }]),
    UploadedDocument.aggregate([{ $match: { ...live, trashedAt: { $ne: null } } }, { $group: { _id: null, files: { $sum: 1 }, bytes: { $sum: '$size' } } }]),
    UploadedDocument.aggregate([{ $match: live }, { $group: { _id: '$category', files: { $sum: 1 } } }]),
    FileFolder.countDocuments({ userId }), UploadedDocument.countDocuments({ ...live, isStarred: true }),
    UploadedDocument.find(live).sort({ size: -1 }).limit(5), UploadedDocument.find(live).sort({ createdAt: -1 }).limit(6),
    UploadedDocument.find({ ...live, lastOpenedAt: { $ne: null } }).sort({ lastOpenedAt: -1 }).limit(6), UploadedDocument.find({ ...live, isStarred: true }).sort({ updatedAt: -1 }).limit(6),
    UploadedDocument.aggregate([{ $match: live }, { $sort: { createdAt: 1 } }, { $group: { _id: '$sha256', n: { $sum: 1 }, size: { $first: '$size' }, files: { $push: { id: { $toString: '$_id' }, name: { $ifNull: ['$name', '$originalName'] } } } } }, { $match: { n: { $gt: 1 } } }, { $sort: { size: -1 } }, { $limit: 20 }]),
  ]);
  const kinds = {};
  for (const t of byType) { const k = (kinds[kindOf(t._id)] ??= { files: 0, bytes: 0 }); k.files += t.files; k.bytes += t.bytes; }
  const bytes = byType.reduce((n, t) => n + t.bytes, 0);
  return {
    files: byType.reduce((n, t) => n + t.files, 0), folders: folderCount, starred, bytes, trash: { files: trashSum?.files ?? 0, bytes: trashSum?.bytes ?? 0 }, used: bytes + (trashSum?.bytes ?? 0), quota: env.FILES_QUOTA_MB ? env.FILES_QUOTA_MB * 1024 * 1024 : null,
    kinds: Object.entries(kinds).map(([kind, v]) => ({ kind, ...v })).sort((a, b) => b.bytes - a.bytes), categories: byCategory.map((c) => ({ category: c._id ?? null, files: c.files })).sort((a, b) => b.files - a.files),
    largest: largest.map(toItem), uploaded: uploaded.map(toItem), opened: opened.map(toItem), starredFiles: starredFiles.map(toItem), duplicates: twins.map((t) => ({ size: t.size, files: t.files })),
  };
}
export async function search(user, q) {
  // Smart Upload documents have their own group in the search, which also looks at their text.
  const found = await rows(user.id, { purpose: { $ne: 'document' }, view: 'all', q, sort: 'modified', dir: 'desc', skip: 0, limit: 6 });
  return found.map((f) => ({ title: f.name, subtitle: 'My Files', link: `/files/view/lifeos/${f.id}` }));
}
