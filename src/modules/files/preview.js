import { UPLOAD_TYPES, extensionOf, GOOGLE } from '../../shared/file-kinds.js';
import { zipEntries, zipText } from './zip.js';

/** Types a browser may show directly. Everything else is only ever sent as a download, so a stored web page can't run here. */
export const INLINE = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'text/plain'];
export const PREVIEW_LIMIT = 25 * 1024 * 1024;
const MAX_TEXT = 200_000; const MAX_ROWS = 300; const MAX_COLUMNS = 40; const MAX_SHEETS = 10; const MAX_BLOCKS = 3000;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
/** Every <tag>…</tag> in order. Plain searching keeps the time in step with the size, even for a file made to be slow to read. */
function each(xml, tag) {
  const out = []; const open = `<${tag}`; const close = `</${tag}>`;
  for (let at = xml.indexOf(open); at >= 0;) {
    const gt = xml.indexOf('>', at);
    if (gt < 0) break;
    let end = gt + 1;
    if (/[\s>/]/.test(xml[at + open.length])) {
      if (xml[gt - 1] !== '/') { end = xml.indexOf(close, gt); if (end < 0) break; end += close.length; }
      out.push(xml.slice(at, end));
    } else end = at + open.length;
    at = xml.indexOf(open, end);
  }
  return out;
}

export function decodeText(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
export function parseCsv(text) {
  const head = text.slice(0, text.indexOf('\n') + 1 || undefined);
  const separator = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length && rows.length <= MAX_ROWS; i += 1) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === separator) { row.push(cell); cell = ''; }
    else if (c === '\n') { rows.push([...row, cell.replace(/\r$/, '')]); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}
const table = (sheets) => ({
  type: 'table', truncated: sheets.length > MAX_SHEETS || sheets.some((s) => s.rows.length > MAX_ROWS || s.rows.some((r) => r.length > MAX_COLUMNS)),
  sheets: sheets.slice(0, MAX_SHEETS).map((s) => ({ name: s.name, rows: s.rows.slice(0, MAX_ROWS).map((r) => Array.from(r.slice(0, MAX_COLUMNS), (c) => c ?? '')) })),
});
/** Paragraphs of a Word or PowerPoint part; w: and a: use the same ideas under different names. */
const paragraphs = (xml, p) => xml.split(`</${p}:p>`).map((part) => decode([...part.matchAll(new RegExp(`<${p}:t(?:\\s[^<>]*)?>([^<]*)</${p}:t>|<${p}:(tab|br)\\b[^<>]*>`, 'g'))].map((m) => (m[2] ? (m[2] === 'tab' ? '\t' : '\n') : m[1])).join(''))).filter((t) => t.trim());

function word(b, entries) {
  const blocks = paragraphs(zipText(b, entries, 'word/document.xml') ?? '', 'w');
  return { type: 'blocks', sections: [{ title: null, blocks: blocks.slice(0, MAX_BLOCKS) }], truncated: blocks.length > MAX_BLOCKS };
}
function slides(b, entries) {
  const names = [...entries.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((x, y) => x.match(/\d+/)[0] - y.match(/\d+/)[0]);
  return { type: 'blocks', truncated: names.length > 100, sections: names.slice(0, 100).map((n, i) => ({ title: `Slide ${i + 1}`, blocks: paragraphs(zipText(b, entries, n) ?? '', 'a') })) };
}
const DAY = 86_400_000;
const serialDate = (n) => { const iso = new Date(Date.UTC(1899, 11, 30) + Math.round(n * DAY / 1000) * 1000).toISOString(); return n < 1 ? iso.slice(11, 16) : n % 1 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10); };
function workbook(b, entries) {
  const shared = each(zipText(b, entries, 'xl/sharedStrings.xml') ?? '', 'si').map((si) => decode([...si.split('<rPh').map((x, i) => (i ? x.slice(x.indexOf('</rPh>') + 6) : x)).join('').matchAll(/<t(?:\s[^<>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join('')));
  const styles = zipText(b, entries, 'xl/styles.xml') ?? '';
  const custom = new Map(each(styles, 'numFmt').map((t) => [attr(t, 'numFmtId'), attr(t, 'formatCode') ?? '']));
  const isDate = each(each(styles, 'cellXfs')[0] ?? '', 'xf').map((x) => { const id = attr(x, 'numFmtId'); return (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[dyh]/i.test((custom.get(id) ?? '').replace(/"[^"]*"|&quot;.*?&quot;|\[[^\]]*\]|\\./g, '')); });
  const targets = new Map(each(zipText(b, entries, 'xl/_rels/workbook.xml.rels') ?? '', 'Relationship').map((r) => [attr(r, 'Id'), (attr(r, 'Target') ?? '').replace(/^\/?(xl\/)?/, 'xl/')]));
  const read = (path) => {
    const rows = [];
    for (const r of each(zipText(b, entries, path) ?? '', 'row').slice(0, MAX_ROWS + 1)) {
      const row = [];
      for (const c of each(r, 'c')) {
        const letters = /^[A-Z]{1,3}/.exec(attr(c, 'r') ?? '')?.[0];
        const column = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : row.length;
        const value = /<v(?:\s[^<>]*)?>([^<]*)<\/v>/.exec(c)?.[1] ?? ''; const type = attr(c, 't');
        row[column] = type === 's' ? shared[value] ?? '' : type === 'inlineStr' ? decode(/<t(?:\s[^<>]*)?>([^<]*)<\/t>/.exec(c)?.[1] ?? '') : type === 'b' ? (value === '1' ? 'TRUE' : 'FALSE') : value && !type && isDate[attr(c, 's')] ? serialDate(Number(value)) : decode(value);
      }
      rows[Number(attr(r, 'r') ?? rows.length + 1) - 1 > MAX_ROWS ? rows.length : Number(attr(r, 'r') ?? rows.length + 1) - 1] = row;
    }
    return Array.from(rows, (r) => r ?? []);
  };
  return table(each(zipText(b, entries, 'xl/workbook.xml') ?? '', 'sheet').slice(0, MAX_SHEETS + 1).map((s) => ({ name: decode(attr(s, 'name') ?? ''), rows: read(targets.get(attr(s, 'r:id'))) })));
}

const none = (reason) => ({ type: 'none', reason });
/** What the preview screen should show. `read` is called only when text has to be taken out of the file. */
export async function previewOf({ name, mimeType, size }, read) {
  if (mimeType.startsWith('image/') && INLINE.includes(mimeType)) return { type: 'image' };
  if (mimeType === 'application/pdf' || ['document', 'spreadsheet', 'presentation', 'drawing'].some((t) => mimeType === GOOGLE + t)) return { type: 'pdf' };
  const office = { [UPLOAD_TYPES.docx]: word, [UPLOAD_TYPES.pptx]: slides, [UPLOAD_TYPES.xlsx]: workbook }[mimeType];
  const text = ['text/plain', 'text/markdown', 'text/csv'].includes(mimeType);
  if (!office && !text) return none('There is no preview for this type of file.');
  if (size > PREVIEW_LIMIT) return none('This file is too large to preview.');
  const buffer = await read();
  if (text) {
    const all = decodeText(buffer);
    return mimeType === 'text/csv' || extensionOf(name) === 'csv' ? table([{ name: '', rows: parseCsv(all) }]) : { type: 'text', text: all.slice(0, MAX_TEXT), truncated: all.length > MAX_TEXT };
  }
  try { const entries = zipEntries(buffer); return entries ? { ...office(buffer, entries), textOnly: true } : none('This file is damaged or protected with a password.'); }
  catch { return none('This file could not be read for a preview.'); }
}
