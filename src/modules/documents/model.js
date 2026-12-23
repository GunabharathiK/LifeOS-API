import { defineModel, ObjectId } from '../../shared/model.js';

/** What was read from a document. Shown on the review screen; nothing here is saved to a module until confirmed. */
export const ExtractedRecord = defineModel('ExtractedRecord', 'extractedRecords', {
  documentId: { type: ObjectId, ref: 'UploadedDocument', required: true },
  text: { type: String, default: '' },
  engine: { type: String, enum: ['ocr', 'pdf-text', 'ai'], default: 'ocr' },
  scanConfidence: { type: Number, default: 0 }, // 0 to 1
  pages: { type: Number, default: 1 },
  truncated: { type: Boolean, default: false },
  type: { type: String, required: true },
  typeConfidence: { type: Number, default: 0 },
  otherTypes: { type: [String], default: [] },
  fields: { type: Object, default: {} }, // { name: { value, confidence } }
  aiNote: { type: String, default: null },
}, (s) => s.index({ documentId: 1 }, { unique: true }));

/** Work queue. A job is claimed with a time-limited lease, so a crashed worker's job is picked up again. */
export const ProcessingJob = defineModel('ProcessingJob', 'documentProcessingJobs', {
  documentId: { type: ObjectId, ref: 'UploadedDocument', required: true },
  status: { type: String, enum: ['queued', 'running', 'done', 'failed'], default: 'queued' },
  options: { type: Object, default: {} }, // { hint, thorough, ai }
  attempts: { type: Number, default: 0 },
  runAt: { type: Date, default: Date.now },
  leaseUntil: { type: Date, default: null },
  lastError: { type: String, default: null },
}, (s) => { s.index({ status: 1, runAt: 1 }); s.index({ documentId: 1 }, { unique: true }); });
