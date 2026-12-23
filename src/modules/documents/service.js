import { logger } from '../../config/logger.js';
import { todayKey } from '../../shared/dates.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import { contains } from '../../shared/validation.js';
import { getUser } from '../auth/index.js';
import * as career from '../career/index.js';
import * as categories from '../categories/index.js';
import * as files from '../files/index.js';
import { accounts, findSimilar } from '../finance/index.js';
import { notify } from '../notifications/index.js';
import { aiAvailable, readWithAi } from './ai.js';
import { classify } from './extract/classify.js';
import { extractFields } from './extract/extract.js';
import { maskSecrets } from './extract/parsers.js';
import { ExtractedRecord, ProcessingJob } from './model.js';
import { readDocument } from './ocr.js';
import { TYPES } from './types.js';

const LEASE_MS = 10 * 60_000;
const MAX_ATTEMPTS = 3;

async function enqueue(doc, options) {
  await ProcessingJob.findOneAndUpdate({ documentId: doc._id }, { userId: doc.userId, status: 'queued', options, attempts: 0, runAt: new Date(), leaseUntil: null, lastError: null }, { upsert: true });
}
/** Stores each file on its own, so one bad file doesn't lose the others. */
export async function upload(user, uploads, hint) {
  const uploaded = []; const failed = [];
  for (const f of uploads) {
    try {
      const doc = await files.store(user.id, { buffer: f.buffer, originalName: f.originalname, purpose: 'document', status: 'uploaded', scanOnly: true });
      await enqueue(doc, { hint });
      uploaded.push(doc);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      failed.push({ name: f.originalname, message: err.message });
    }
  }
  if (!uploaded.length) throw badRequest(failed.map((f) => f.message).join('. '));
  return { uploaded, failed };
}
/** Reads a file that is already in My Files. Asking again for one that was read before just opens it. */
export async function readStored(user, fileId) {
  const doc = await files.sendToReading(user.id, fileId);
  if (doc) { await enqueue(doc, {}); return doc; }
  const now = await files.get(user.id, fileId);
  if (now.purpose === 'document' && !now.trashedAt) return now;
  throw badRequest(now.provider === 'google_drive' ? 'Copy this file into LifeOS first, then read it' : 'Smart Upload can only read JPG, PNG, WEBP and PDF files');
}
async function getDoc(userId, id) {
  const doc = await files.get(userId, id);
  if (doc.purpose !== 'document') throw notFound('Document');
  return doc;
}
const readFields = async (user, type, text, scan) => {
  const [apps, accs, cats] = await Promise.all([career.applications.list(user.id), accounts.list(user.id), categories.list(user.id)]);
  return extractFields(type, { text, today: todayKey(user.timezone), apps, accounts: accs, categories: cats }, scan);
};

// ---- Background work
async function processJob(job) {
  const doc = await files.findById(job.documentId);
  if (!doc) { await job.deleteOne(); return; }
  const user = await getUser(doc.userId);
  await files.setStatus(doc._id, { status: 'processing', error: null });
  const { hint = null, thorough = false, ai = false } = job.options ?? {};
  const buffer = await files.readContent(user.id, doc._id);
  const read = await readDocument(buffer, doc.mimeType, { thorough });
  const text = maskSecrets(read.text).slice(0, 100_000);
  const kind = classify(text, { isImage: doc.mimeType !== 'application/pdf', hint });
  let result = { type: kind.type, typeConfidence: kind.confidence, otherTypes: kind.others, fields: await readFields(user, kind.type, text, read.confidence), engine: read.engine, aiNote: null };
  if (ai && aiAvailable()) {
    try {
      const better = await readWithAi({ buffer, mimeType: doc.mimeType, today: todayKey(user.timezone) });
      // Local rules still supply links to your own accounts, categories and applications.
      result = { ...result, ...better, fields: { ...(await readFields(user, better.type, text, read.confidence)), ...better.fields }, engine: 'ai' };
    } catch (err) {
      logger.warn({ documentId: doc.id, name: err.name, status: err.status }, 'AI reading failed');
      result.aiNote = 'The AI service could not read this document, so the on-device result is shown.';
    }
  }
  await ExtractedRecord.findOneAndUpdate({ documentId: doc._id }, { userId: doc.userId, text, scanConfidence: read.confidence, pages: read.pages, truncated: read.truncated, ...result }, { upsert: true });
  await files.setStatus(doc._id, { status: 'review' });
}
async function claim(now) {
  return ProcessingJob.findOneAndUpdate(
    { $or: [{ status: 'queued', runAt: { $lte: now } }, { status: 'running', leaseUntil: { $lte: now } }] },
    { $set: { status: 'running', leaseUntil: new Date(now.getTime() + LEASE_MS) }, $inc: { attempts: 1 } }, { sort: { runAt: 1 }, returnDocument: 'after' });
}
/** Works through the queue one document at a time. Safe to run in several processes. */
export async function drain() {
  let worked = false;
  for (let job = await claim(new Date()); job; job = await claim(new Date())) {
    worked = true;
    try {
      if (job.attempts > MAX_ATTEMPTS) throw new AppError(500, 'GAVE_UP', 'Reading this document kept failing. Try again, or keep the original without reading it.');
      await processJob(job);
      await ProcessingJob.updateOne({ _id: job._id }, { status: 'done', leaseUntil: null });
    } catch (err) {
      const final = err instanceof AppError || job.attempts >= MAX_ATTEMPTS;
      logger.warn({ documentId: String(job.documentId), attempt: job.attempts, message: err.message }, 'document processing failed');
      await ProcessingJob.updateOne({ _id: job._id }, final ? { status: 'failed', leaseUntil: null, lastError: err.message } : { status: 'queued', leaseUntil: null, lastError: err.message, runAt: new Date(Date.now() + 5000 * 2 ** job.attempts) });
      if (final) await files.setStatus(job.documentId, { status: 'failed', error: err instanceof AppError ? err.message : 'This document could not be read. Try again, or keep the original without reading it.' });
    }
  }
  if (worked) await announce();
}
/** One notification when a batch is ready, not one per file. */
async function announce() {
  const since = new Date(Date.now() - 5 * 60_000);
  for (const userId of await files.ownersReadySince(since)) {
    if (await files.isStillReading(userId)) continue;
    const ready = await files.listReady(userId);
    const newest = ready[0];
    await notify(await getUser(userId), { dedupeKey: `documents:${newest.id}:${newest.updatedAt.getTime()}`, module: 'documents', title: ready.length === 1 ? 'A document is ready to review' : `${ready.length} documents are ready to review`, body: 'Check the details before they are saved.', link: ready.length === 1 ? `/upload/${newest.id}` : '/upload' });
  }
}

// ---- Review
async function findDuplicates(user, doc, record) {
  const out = [];
  const same = await files.findDuplicate(user.id, doc.sha256, doc._id);
  if (same) out.push({ kind: 'file', message: same.status === 'organized' && same.savedTo ? `This exact file was already saved as “${same.savedTo.label}”.` : 'You already uploaded this exact file.', link: same.savedTo?.link ?? `/upload/${same.id}` });
  const v = Object.fromEntries(Object.entries(record?.fields ?? {}).map(([k, x]) => [k, x.value]));
  if (['receipt', 'bank'].includes(record?.type) && v.amount) {
    const t = await findSimilar(user.id, { type: record.type === 'bank' ? v.type : 'expense', amount: v.amount, date: v.date, merchant: v.merchant, title: v.title, reference: v.reference });
    if (t && !(same?.savedTo?.recordId === t.id)) out.push({ kind: 'record', message: `This looks like “${t.title}” on ${t.date}, which is already in your transactions.`, link: `/finance/transactions?open=${t.id}` });
  }
  return out;
}
export async function detail(user, id) {
  const document = await getDoc(user.id, id);
  const extraction = await ExtractedRecord.findOne({ documentId: document._id, userId: user.id });
  return { document, extraction, duplicates: ['review', 'failed'].includes(document.status) ? await findDuplicates(user, document, extraction) : [] };
}
/** Reads the same text again as another category, when the suggestion was wrong. */
export async function reclassify(user, id, type) {
  await getDoc(user.id, id);
  const record = await ExtractedRecord.findOne({ documentId: id, userId: user.id });
  if (!record) throw badRequest('This document has not been read yet');
  return { type, fields: await readFields(user, type, record.text, record.scanConfidence) };
}
const OPEN = ['review', 'failed'];
/** Only one request at a time can finish a document, so a double click can't save it twice. */
async function claimReview(user, id) {
  const doc = await files.changeIf(user.id, id, OPEN, { status: 'processing' });
  if (doc) return doc; // as it was before the claim
  const now = await getDoc(user.id, id);
  throw conflict('NOT_REVIEWABLE', now.status === 'organized' ? 'This document is already saved' : now.status === 'rejected' ? 'This document was rejected. Read it again to reopen it.' : 'This document is still being read');
}
export async function save(user, id, { type, values, allowDuplicate }) {
  const doc = await claimReview(user, id);
  try {
    const allowed = Object.fromEntries(TYPES[type].fields.filter((f) => Object.hasOwn(values, f.name)).map((f) => [f.name, values[f.name]]));
    if (!allowDuplicate && !['receipt', 'bank', 'other'].includes(type)) {
      const same = await files.findDuplicate(user.id, doc.sha256, doc._id);
      if (same?.status === 'organized' && same.savedTo?.recordId) throw conflict('POSSIBLE_DUPLICATE', `This exact file was already saved as “${same.savedTo.label}”. Save it again anyway?`, { link: same.savedTo.link });
    }
    const savedTo = { type, ...(await TYPES[type].save(user, allowed, doc, { allowDuplicate })) };
    return await files.setStatus(doc._id, { status: 'organized', savedTo, error: null });
  } catch (err) {
    await files.setStatus(doc._id, { status: doc.status });
    throw err;
  }
}
export async function reject(user, id) { const doc = await claimReview(user, id); return files.setStatus(doc._id, { status: 'rejected', error: null }); }
export async function retry(user, id, options) {
  const doc = await files.changeIf(user.id, id, [...OPEN, 'rejected'], { status: 'uploaded', error: null }, { returnDocument: 'after' });
  if (!doc) { await getDoc(user.id, id); throw conflict('NOT_REVIEWABLE', 'This document is saved or still being read'); }
  if (options.ai && !aiAvailable()) { await files.setStatus(doc._id, { status: 'review' }); throw badRequest('AI reading is not set up on this server'); }
  await enqueue(doc, { thorough: true, ai: !!options.ai });
  return doc;
}
/** Drops what was read from a file. Also runs when the file is permanently deleted in My Files. */
export const forget = (documentId) => Promise.all([ExtractedRecord.deleteOne({ documentId }), ProcessingJob.deleteOne({ documentId })]);
export async function remove(user, id) {
  const doc = await getDoc(user.id, id);
  if (doc.status === 'processing') throw conflict('BUSY', 'This document is being read. Try again in a moment.');
  if (doc.savedTo?.recordId) throw conflict('IN_USE', `This file belongs to “${doc.savedTo.label}”, so it is kept with that record.`);
  await forget(doc.id);
  // A file that is also kept in My Files is only taken out of Smart Upload.
  if (doc.inLibrary) await files.keepInLibrary(user.id, id); else await files.remove(user.id, id);
}
export async function list(user, { status, q }) {
  const docs = await files.listDocuments(user.id, status);
  const records = await ExtractedRecord.find({ userId: user.id, documentId: { $in: docs.map((d) => d._id) } }).select('documentId type typeConfidence text');
  const byDoc = new Map(records.map((r) => [String(r.documentId), r]));
  const re = q && contains(q);
  return docs.filter((d) => !re || re.test(d.originalName) || re.test(byDoc.get(d.id)?.text ?? '')).map((d) => ({ ...d.toJSON(), type: byDoc.get(d.id)?.type ?? null }));
}
export async function dashboard(user) {
  const n = await files.countByStatus(user);
  return { review: n.review ?? 0, processing: (n.processing ?? 0) + (n.uploaded ?? 0), failed: n.failed ?? 0 };
}
export const search = async (user, q) => (await list(user, { q })).slice(0, 5).map((d) => ({ title: d.originalName, subtitle: d.savedTo?.label ?? 'Uploaded document', link: `/upload/${d.id}` }));
/** After a crash: documents left mid-save go back to review, and uploads that never reached the queue are queued. */
export async function recover() {
  const stuck = await files.listStranded(new Date(Date.now() - LEASE_MS));
  for (const d of stuck) {
    if (await ProcessingJob.exists({ documentId: d._id, status: { $in: ['queued', 'running'] } })) continue;
    if (d.status === 'processing' && (await ExtractedRecord.exists({ documentId: d._id }))) await files.setStatus(d._id, { status: 'review' });
    else await enqueue(d, {});
  }
}
