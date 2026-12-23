import { defineModel, ObjectId } from '../../shared/model.js';

export const CATEGORIES = ['personal', 'education', 'career', 'finance', 'health', 'shopping', 'images', 'other'];
const isStored = function isStored() { return this.provider !== 'google_drive'; };
/**
 * Metadata for every stored file, whichever module it came from; contents are never in the database.
 * Other modules refer to a file by this record's id, so one file can be used in many places without copies.
 * purpose: attachment (added in a module's form), document (Smart Upload), library (My Files),
 * or reference: a pointer to a Google Drive file, made only when one is attached to a record. It holds no content.
 */
export const UploadedDocument = defineModel('UploadedDocument', 'uploadedDocuments', {
  purpose: { type: String, enum: ['attachment', 'document', 'library', 'reference'], default: 'attachment' },
  provider: { type: String, enum: ['lifeos', 'google_drive'], default: 'lifeos' },
  providerFileId: { type: String }, // the original Google Drive id
  originalName: { type: String, required: true },
  name: { type: String, default: null }, // chosen in My Files; originalName is used until then
  mimeType: { type: String, required: true },
  size: { type: Number, default: 0 },
  sha256: { type: String, required: isStored },
  storage: { type: String, enum: ['local', 's3'], default: 'local' },
  storageKey: { type: String, required: isStored, select: false },
  status: { type: String, enum: ['stored', 'uploaded', 'processing', 'review', 'organized', 'failed', 'rejected'], default: 'stored' },
  error: { type: String, default: null },
  savedTo: { type: Object, default: null }, // { module, type, recordId, label, link }
  inLibrary: { type: Boolean, default: false }, // uploaded to or organised in My Files, so Smart Upload must not delete it
  folderId: { type: ObjectId, ref: 'FileFolder', default: null },
  tags: { type: [String], default: [] },
  description: { type: String, default: '' },
  category: { type: String, enum: [...CATEGORIES, null], default: null },
  isStarred: { type: Boolean, default: false },
  lastOpenedAt: { type: Date, default: null },
  trashedAt: { type: Date, default: null },
}, (s) => {
  s.index({ userId: 1, sha256: 1 }); s.index({ userId: 1, purpose: 1, status: 1, createdAt: -1 }); s.index({ userId: 1, trashedAt: 1, folderId: 1 });
  s.index({ userId: 1, providerFileId: 1 }, { unique: true, partialFilterExpression: { providerFileId: { $type: 'string' } } });
});

export const FileFolder = defineModel('FileFolder', 'file_folders', {
  name: { type: String, required: true }, parentId: { type: ObjectId, ref: 'FileFolder', default: null }, isStarred: { type: Boolean, default: false },
}, (s) => s.index({ userId: 1, parentId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } }));

/** One per file sent to My Files. It is the upload history, and what makes cancelling reliable. */
export const UploadJob = defineModel('FileUploadJob', 'file_upload_jobs', {
  name: { type: String, required: true }, size: { type: Number, required: true }, folderId: { type: ObjectId, default: null },
  status: { type: String, enum: ['pending', 'receiving', 'completed', 'failed', 'cancelled'], default: 'pending' }, error: { type: String, default: null }, fileId: { type: ObjectId, default: null },
}, (s) => s.index({ userId: 1, createdAt: -1 }));
