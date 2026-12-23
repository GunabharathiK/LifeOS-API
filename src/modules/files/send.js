import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { INLINE } from './preview.js';

/** Streams a private file. Only harmless types are shown in the browser; the rest can only be downloaded. */
export async function sendFile(res, { name, mimeType, size, body }, { download = false } = {}) {
  const inline = !download && INLINE.includes(mimeType);
  res.set({
    'Content-Type': inline ? (mimeType === 'text/plain' ? 'text/plain; charset=utf-8' : mimeType) : 'application/octet-stream', ...(size !== null && { 'Content-Length': size }),
    'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    // PDFs need the browser's viewer, which a sandbox directive disables.
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'${mimeType === 'application/pdf' ? '' : '; sandbox'}`,
  });
  try { await pipeline(body instanceof Readable ? body : Readable.fromWeb(body), res); }
  catch { res.destroy(); } // the reader left, or the source broke off; the headers are already sent
}
