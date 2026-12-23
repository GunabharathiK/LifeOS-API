import { UploadedDocument } from './model.js';

/** Smart Upload's view of stored files. Its status changes go through here, so this module alone touches the collection. */
const DOCUMENT = { purpose: 'document' };
export const findById = (id) => UploadedDocument.findById(id);
export const setStatus = (id, patch) => UploadedDocument.findByIdAndUpdate(id, patch, { returnDocument: 'after' });
/** Changes a document only if it is still in one of the given states. Returns null when it isn't. */
export const changeIf = (userId, id, statuses, patch, { returnDocument = 'before' } = {}) => UploadedDocument.findOneAndUpdate({ _id: id, userId, ...DOCUMENT, status: { $in: statuses } }, patch, { returnDocument });
export const listDocuments = (userId, status) => UploadedDocument.find({ userId, ...DOCUMENT, trashedAt: null, ...(status && { status }) }).sort({ createdAt: -1 }).limit(200);
export const findDuplicate = (userId, sha256, exceptId) => UploadedDocument.findOne({ userId, sha256, ...DOCUMENT, trashedAt: null, status: { $ne: 'rejected' }, _id: { $ne: exceptId } }).sort({ 'savedTo.recordId': -1 }); // a saved copy comes first
export const ownersReadySince = (since) => UploadedDocument.distinct('userId', { ...DOCUMENT, trashedAt: null, status: 'review', updatedAt: { $gte: since } });
export const isStillReading = (userId) => UploadedDocument.exists({ userId, status: { $in: ['uploaded', 'processing'] } });
export const listReady = (userId) => UploadedDocument.find({ userId, ...DOCUMENT, trashedAt: null, status: 'review' }).sort({ updatedAt: -1 });
export const listStranded = (before) => UploadedDocument.find({ ...DOCUMENT, status: { $in: ['processing', 'uploaded'] }, updatedAt: { $lte: before } });
export async function countByStatus(user) {
  const rows = await UploadedDocument.aggregate([{ $match: { userId: user._id, ...DOCUMENT, trashedAt: null } }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
  return Object.fromEntries(rows.map((r) => [r._id, r.n]));
}
/** Hands a stored file to Smart Upload. It stays the same file, so nothing is copied. Null when it can't be read. */
export const sendToReading = (userId, id) => UploadedDocument.findOneAndUpdate({ _id: id, userId, purpose: { $in: ['library', 'attachment'] }, trashedAt: null, mimeType: { $in: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] } }, { purpose: 'document', status: 'uploaded', error: null, inLibrary: true }, { returnDocument: 'after' });
/** The opposite: Smart Upload is done with it, and the file stays in My Files. */
export const keepInLibrary = (userId, id) => UploadedDocument.updateOne({ _id: id, userId }, { purpose: 'library', status: 'stored', error: null, savedTo: null });
