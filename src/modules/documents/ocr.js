import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import { createWorker, PSM } from 'tesseract.js';
import { badRequest } from '../../shared/errors.js';

/** Local text recognition with Tesseract. The language data ships with the app, so nothing is downloaded or sent anywhere. */
const require = createRequire(import.meta.url);
const packageDir = (name) => path.dirname(require.resolve(`${name}/package.json`));
const LANG_PATH = path.join(packageDir('@tesseract.js-data/eng'), '4.0.0_best_int');
const MAX_PAGES = 10;
const PAGE_TIMEOUT = 60_000;
const IDLE_MS = 60_000;

let worker = null; let idle = null;
async function getWorker() {
  clearTimeout(idle);
  worker ??= createWorker('eng', 1, { langPath: LANG_PATH, gzip: true, cacheMethod: 'none', errorHandler: () => {} })
    // Read rows across the page: receipts put names left and prices right.
    .then(async (w) => { await w.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_COLUMN, preserve_interword_spaces: '1' }); return w; })
    .catch((err) => { worker = null; throw err; });
  return worker;
}
export async function stopOcr() {
  clearTimeout(idle);
  const w = worker; worker = null;
  if (w) await (await w).terminate();
}
/** The engine holds about 100 MB, so it is released after a quiet minute. */
const release = () => { clearTimeout(idle); idle = setTimeout(() => stopOcr().catch(() => {}), IDLE_MS); idle.unref(); };

async function recognise(image) {
  const w = await getWorker();
  let timer;
  try {
    const { data } = await Promise.race([w.recognize(image), new Promise((_, no) => { timer = setTimeout(() => no(new Error('Reading this page took too long')), PAGE_TIMEOUT); })]);
    return { text: data.text ?? '', confidence: (data.confidence ?? 0) / 100 };
  } catch (err) { await stopOcr().catch(() => {}); throw err; } finally { clearTimeout(timer); }
}
/** Straightens by the camera's orientation tag, enlarges small text, evens out contrast, and turns dark screenshots light. */
async function prepare(buffer) {
  const base = sharp(buffer, { limitInputPixels: 50_000_000 }).rotate().flatten({ background: '#ffffff' }).greyscale();
  const { data, info } = await base.png().toBuffer({ resolveWithObject: true });
  const long = Math.max(info.width, info.height);
  const target = long < 1000 ? long * 2.5 : long < 1800 ? long * 1.6 : Math.min(long, 3000);
  const { channels: [c] } = await sharp(data).stats();
  let img = sharp(data).resize({ width: Math.round((info.width * target) / long) });
  if (c.mean < 110) img = img.negate({ alpha: false });
  return img.normalise().sharpen().png().toBuffer();
}
const words = (t) => t.match(/[A-Za-z]{3,}/g)?.length ?? 0;
const worth = (r) => r.confidence * Math.min(1, words(r.text) / 4);
const GOOD = 0.7;
/** Reads one image. If the first pass is poor, the page may be sideways or upside down, so the other turns are tried. */
export async function readImage(buffer, { thorough = false } = {}) {
  const image = await prepare(buffer);
  let best = { ...(await recognise(image)), turn: 0 };
  if (thorough || worth(best) < GOOD) {
    for (const turn of [90, 270, 180]) {
      const r = { ...(await recognise(await sharp(image).rotate(turn).png().toBuffer())), turn };
      if (worth(r) > worth(best)) best = r;
      if (!thorough && worth(best) >= GOOD + 0.1) break;
    }
  }
  return worth(best) < 0.3 ? { text: '', confidence: 0, turn: 0 } : best; // noise from a photo with no writing
}

async function openPdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const dir = packageDir('pdfjs-dist').replaceAll('\\', '/');
  try {
    return await pdfjs.getDocument({ data: new Uint8Array(buffer), standardFontDataUrl: `${dir}/standard_fonts/`, cMapUrl: `${dir}/cmaps/`, wasmUrl: `${dir}/wasm/`, iccUrl: `${dir}/iccs/`, verbosity: 0, stopAtErrors: false }).promise;
  } catch (err) {
    throw badRequest(err?.name === 'PasswordException' ? 'This PDF is password protected. Save a copy without the password and upload that.' : 'This PDF is damaged and could not be opened');
  }
}
/** Rebuilds lines from positioned text. */
async function pageText(page) {
  const { items } = await page.getTextContent();
  const rows = [];
  for (const it of items) {
    if (!it.str?.trim()) continue;
    const [x, y] = [it.transform[4], it.transform[5]];
    const row = rows.find((r) => Math.abs(r.y - y) < 3);
    if (row) row.parts.push({ x, end: x + it.width, s: it.str }); else rows.push({ y, parts: [{ x, end: x + it.width, s: it.str }] });
  }
  return rows.sort((a, b) => b.y - a.y).map((r) => r.parts.sort((a, b) => a.x - b.x).reduce((s, p, i, all) => s + (i && p.x - all[i - 1].end > 1 && !s.endsWith(' ') ? ' ' : '') + p.s, '')).join('\n');
}
async function readPdf(buffer, options) {
  const { createCanvas } = await import('@napi-rs/canvas');
  const pdf = await openPdf(buffer);
  try {
    const count = Math.min(pdf.numPages, MAX_PAGES);
    const out = []; let scanned = 0;
    for (let n = 1; n <= count; n++) {
      const page = await pdf.getPage(n);
      const text = await pageText(page);
      if (words(text) >= 5) out.push({ text, confidence: 0.99 });
      else {
        scanned++;
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(3, 2400 / Math.max(size.width, size.height)) });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise;
        out.push(await readImage(canvas.toBuffer('image/png'), options));
      }
      page.cleanup();
    }
    const read = out.filter((p) => p.text);
    return { text: read.map((p) => p.text.trim()).join('\n\n'), confidence: read.length ? read.reduce((s, p) => s + p.confidence, 0) / read.length : 0, pages: count, truncated: pdf.numPages > count, engine: scanned ? 'ocr' : 'pdf-text' };
  } finally { await pdf.loadingTask.destroy(); }
}
/** Text of an uploaded image or PDF. Digital PDFs are read directly; scanned pages go through OCR. */
export async function readDocument(buffer, mimeType, options = {}) {
  try {
    if (mimeType === 'application/pdf') return await readPdf(buffer, options);
    const { text, confidence } = await readImage(buffer, options);
    return { text: text.trim(), confidence, pages: 1, truncated: false, engine: 'ocr' };
  } finally { release(); }
}
