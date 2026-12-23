import sharp from 'sharp';
import { AppError, badRequest } from '../../shared/errors.js';
import { UPLOAD_TYPES, extensionOf } from '../../shared/file-kinds.js';
import { zipEntries } from './zip.js';

const MAX_PIXELS = 50_000_000; // stops small files that expand into enormous images
const starts = (b, bytes, at = 0) => bytes.every((x, i) => b[at + i] === x);
const has = (b, word) => b.includes(Buffer.from(word, 'utf16le'));
const unsupported = (message) => new AppError(415, 'UNSUPPORTED_FILE', message);

/** Decides the type from the content. The name and the browser's claimed type are never trusted. */
export function sniffType(b) {
  if (starts(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  if (starts(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  return null;
}
function sniffMore(b, name) {
  if (/^GIF8[79]a/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (starts(b, [0x50, 0x4b, 3, 4]) || starts(b, [0x50, 0x4b, 5, 6])) {
    const entries = zipEntries(b);
    if (!entries) throw badRequest(`${name} is damaged or incomplete`);
    if (!entries.has('[Content_Types].xml')) return UPLOAD_TYPES.zip;
    const parts = [...entries.keys()];
    if (parts.some((p) => /vbaProject\.bin$/i.test(p))) throw unsupported(`${name} contains macros, which can carry malware. Save it without macros first.`);
    return entries.has('word/document.xml') ? UPLOAD_TYPES.docx : entries.has('xl/workbook.xml') ? UPLOAD_TYPES.xlsx : entries.has('ppt/presentation.xml') ? UPLOAD_TYPES.pptx : UPLOAD_TYPES.zip;
  }
  if (starts(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (has(b, '_VBA_PROJECT')) throw unsupported(`${name} contains macros, which can carry malware. Save it without macros first.`);
    return has(b, 'WordDocument') ? UPLOAD_TYPES.doc : has(b, 'PowerPoint Document') ? UPLOAD_TYPES.ppt : has(b, 'Workbook') || has(b, 'Book') ? UPLOAD_TYPES.xls : null;
  }
  // Text has no signature, so it is whatever holds no control characters. UTF-16 is recognised by its marker.
  const text = starts(b, [0xff, 0xfe]) || starts(b, [0xfe, 0xff]) || !b.some((x) => x < 32 && x !== 9 && x !== 10 && x !== 12 && x !== 13);
  return text ? (extensionOf(name) === 'csv' ? 'text/csv' : 'text/plain') : null;
}
async function checkImage(buffer, name) {
  try { await sharp(buffer, { limitInputPixels: MAX_PIXELS }).stats(); }
  catch { throw badRequest(`${name} is damaged or too large to open`); }
}
const checkPdf = (buffer, name) => { if (!buffer.subarray(-2048).includes('%%EOF')) throw badRequest(`${name} is damaged or incomplete`); };

/** Pictures and PDFs only: what Smart Upload can read. */
export async function inspectScan(buffer, name) {
  const mimeType = sniffType(buffer);
  if (!mimeType) throw unsupported(`${name} is not a JPG, PNG, WEBP or PDF file`);
  if (mimeType === 'application/pdf') checkPdf(buffer, name); else await checkImage(buffer, name);
  return mimeType;
}
export function assertExtension(name) {
  if (!UPLOAD_TYPES[extensionOf(name)]) throw unsupported(`${name} can't be stored. Accepted types: ${Object.keys(UPLOAD_TYPES).join(', ').toUpperCase()}`);
}
/** Everything My Files accepts. The extension must be allowed, and the content must really be that type. */
export async function inspectAny(buffer, name) {
  assertExtension(name);
  if (!buffer.length) throw badRequest(`${name} is empty`);
  const claimed = UPLOAD_TYPES[extensionOf(name)];
  const found = sniffType(buffer) ?? sniffMore(buffer, name);
  // Phones often save one picture type under another's name. That is harmless, and the real type is what gets stored.
  const picture = (t) => t?.startsWith('image/');
  if (found !== claimed && !(picture(found) && picture(claimed))) throw unsupported(`${name} is not really a ${extensionOf(name).toUpperCase()} file, so it was refused`);
  if (picture(found)) await checkImage(buffer, name); else if (found === 'application/pdf') checkPdf(buffer, name);
  return found;
}
