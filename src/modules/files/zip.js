import { inflateRawSync } from 'node:zlib';

/** Reads the index of a ZIP file (also DOCX, XLSX and PPTX) without unpacking it. Returns null when it isn't a valid one. */
export function zipEntries(b) {
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i -= 1) if (b.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) return null;
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  const out = new Map();
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) return null;
    const nameLength = b.readUInt16LE(at + 28);
    const name = b.toString('utf8', at + 46, at + 46 + nameLength);
    out.set(name, { encrypted: !!(b.readUInt16LE(at + 8) & 1), method: b.readUInt16LE(at + 10), packed: b.readUInt32LE(at + 20), offset: b.readUInt32LE(at + 42) });
    at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return out;
}
const MAX_PART = 20 * 1024 * 1024; // a small file can claim to unpack to gigabytes
export function zipText(b, entries, name) {
  const e = entries.get(name);
  if (!e || e.encrypted || e.offset + 30 > b.length || b.readUInt32LE(e.offset) !== 0x04034b50) return null;
  const start = e.offset + 30 + b.readUInt16LE(e.offset + 26) + b.readUInt16LE(e.offset + 28);
  const data = b.subarray(start, start + e.packed);
  if (e.method === 0) return data.toString('utf8');
  return e.method === 8 ? inflateRawSync(data, { maxOutputLength: MAX_PART }).toString('utf8') : null;
}
