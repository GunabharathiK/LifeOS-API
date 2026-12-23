import { createHash } from 'node:crypto';
import { env } from '../../config/env.js';
import { emit } from '../../shared/bus.js';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { inspectAny, inspectScan, sniffType } from './inspect.js';
import { UploadedDocument } from './model.js';
import { assertClean } from './scan.js';
import * as storage from './storage/index.js';

export const cleanName = (n) => (n || 'file').normalize('NFC').replace(/[\p{Cc}\p{Bidi_Control}\\/:*?"<>|]/gu, '_').trim().slice(-150) || 'file';
export const nameOf = (doc) => doc.name ?? doc.originalName;
export const sha256Of = (buffer) => createHash('sha256').update(buffer).digest('hex');

export async function usedBytes(userId) {
  const [row] = await UploadedDocument.aggregate([{ $match: { userId: new UploadedDocument.base.Types.ObjectId(String(userId)), provider: { $ne: 'google_drive' } } }, { $group: { _id: null, bytes: { $sum: '$size' } } }]);
  return row?.bytes ?? 0;
}
export async function assertSpace(userId, size) {
  if (env.FILES_QUOTA_MB && (await usedBytes(userId)) + size > env.FILES_QUOTA_MB * 1024 * 1024) throw new AppError(413, 'QUOTA_FULL', `There isn't enough LifeOS storage left (the limit is ${env.FILES_QUOTA_MB} MB). Empty the trash or delete large files.`);
}
/** scanOnly limits the types to what Smart Upload can read. `more` sets other fields, such as the folder. */
export async function store(userId, { buffer, originalName, purpose = 'attachment', status = 'stored', scanOnly = false, more }) {
  const name = cleanName(originalName);
  // Attachments keep accepting a photo or PDF whatever it is called; My Files is strict about names.
  const mimeType = await (scanOnly || (purpose === 'attachment' && sniffType(buffer)) ? inspectScan : inspectAny)(buffer, name);
  await assertClean(buffer, name);
  await assertSpace(userId, buffer.length);
  const at = await storage.put(userId, buffer);
  try { return await UploadedDocument.create({ ...more, userId, purpose, originalName: name, mimeType, size: buffer.length, sha256: sha256Of(buffer), ...at, status }); }
  catch (err) { await storage.remove(at); throw err; }
}
export async function get(userId, id, { withKey } = {}) {
  const q = UploadedDocument.findOne({ _id: id, userId });
  const doc = await (withKey ? q.select('+storageKey') : q);
  if (!doc) throw notFound('File');
  return doc;
}
export const readContent = async (userId, id) => storage.read(await get(userId, id, { withKey: true }));
export async function streamContent(userId, id) {
  try { return await storage.stream(await get(userId, id, { withKey: true })); }
  catch (err) { if (err.code === 'ENOENT' || err.name === 'NoSuchKey') throw new AppError(404, 'NOT_FOUND', 'The stored file is missing'); throw err; }
}
/** The check every module makes before it saves a reference to a file. */
export async function assertOwned(userId, ids = []) {
  const unique = [...new Set(ids.map(String))];
  if (unique.length && (await UploadedDocument.countDocuments({ _id: { $in: unique }, userId })) !== unique.length) throw badRequest('One of the attached files no longer exists');
}
export async function remove(userId, id) {
  const doc = await get(userId, id, { withKey: true });
  await doc.deleteOne();
  if (doc.provider !== 'google_drive') await storage.remove(doc);
  await emit('file.removed', { userId, fileId: doc.id });
}
