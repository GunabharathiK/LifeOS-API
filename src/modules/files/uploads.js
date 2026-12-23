import { env } from '../../config/env.js';
import { AppError, conflict, notFound } from '../../shared/errors.js';
import * as activity from '../activity/index.js';
import * as folders from './folders.js';
import { assertExtension } from './inspect.js';
import { UploadedDocument, UploadJob } from './model.js';
import * as library from './library.js';
import * as files from './service.js';

const STALE = 60 * 60_000;
/** Refuses what can't be accepted before any content is sent. */
export async function begin(userId, { name, size, folderId = null }) {
  const clean = files.cleanName(name);
  assertExtension(clean);
  if (size > env.FILES_MAX_MB * 1024 * 1024) throw new AppError(413, 'TOO_LARGE', `${clean} is larger than ${env.FILES_MAX_MB} MB`);
  await files.assertSpace(userId, size);
  if (folderId) await folders.get(userId, folderId);
  return UploadJob.create({ userId, name: clean, size, folderId });
}
export async function findTwin(userId, sha256) { return UploadedDocument.findOne({ userId, sha256, provider: { $ne: 'google_drive' }, trashedAt: null }); }
/** Stores the content of an upload that was begun. Cancelling at any moment leaves nothing behind. */
export async function receive(userId, id, file, { allowDuplicate, stopped = () => false } = {}) {
  const job = await UploadJob.findOneAndUpdate({ _id: id, userId, status: 'pending' }, { status: 'receiving' }, { returnDocument: 'after' });
  if (!job) { if (await UploadJob.exists({ _id: id, userId })) throw conflict('UPLOAD_CLOSED', 'This upload was cancelled or is already finished'); throw notFound('Upload'); }
  const settle = (patch) => UploadJob.findOneAndUpdate({ _id: id, status: 'receiving' }, patch);
  try {
    if (!allowDuplicate) {
      const twin = await findTwin(userId, files.sha256Of(file.buffer));
      if (twin) { await settle({ status: 'pending' }); throw conflict('DUPLICATE_FILE', `You already have this exact file, as “${files.nameOf(twin)}”.`, { id: twin.id, name: files.nameOf(twin) }); }
    }
    const folderId = job.folderId && (await folders.get(userId, job.folderId))._id;
    const doc = await files.store(userId, { buffer: file.buffer, originalName: job.name, purpose: 'library', more: { inLibrary: true, folderId } });
    if (stopped()) await settle({ status: 'cancelled' });
    else if (await settle({ status: 'completed', fileId: doc._id })) {
      await activity.record(userId, { module: 'files', action: 'file.uploaded', recordId: doc.id, summary: `Uploaded “${files.nameOf(doc)}”` });
      return library.get(userId, doc.id);
    }
    await files.remove(userId, doc.id);
    throw conflict('UPLOAD_CLOSED', 'This upload was cancelled');
  } catch (err) {
    if (err.code !== 'DUPLICATE_FILE') await settle({ status: 'failed', error: err instanceof AppError ? err.message : 'Something went wrong on the server' });
    throw err;
  }
}
export async function cancel(userId, id) {
  const job = await UploadJob.findOneAndUpdate({ _id: id, userId, status: { $in: ['pending', 'receiving'] } }, { status: 'cancelled' }, { returnDocument: 'after' });
  if (job) return job;
  const done = await UploadJob.findOne({ _id: id, userId });
  if (!done) throw notFound('Upload');
  return done;
}
export async function history(userId) {
  const jobs = await UploadJob.find({ userId }).sort({ createdAt: -1 }).limit(50);
  return jobs.map((j) => ({ ...j.toJSON(), status: ['pending', 'receiving'].includes(j.status) && Date.now() - j.updatedAt > STALE ? 'interrupted' : j.status }));
}
