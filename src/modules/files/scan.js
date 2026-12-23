import net from 'node:net';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../shared/errors.js';

export const scanning = () => !!env.CLAMAV_HOST;
/** Sends the content to a ClamAV daemon (INSTREAM). */
export function askClamav(buffer, { host, port, timeout = 60_000 }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    let reply = '';
    socket.setTimeout(timeout, () => socket.destroy(new Error('timed out')));
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let at = 0; at < buffer.length; at += 65_536) {
        const part = buffer.subarray(at, at + 65_536);
        const size = Buffer.alloc(4); size.writeUInt32BE(part.length);
        socket.write(size); socket.write(part);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on('data', (d) => { reply += d; });
    socket.on('error', reject);
    socket.on('close', () => { if (/\bOK\b/.test(reply)) resolve({ clean: true }); else if (/FOUND/.test(reply)) resolve({ clean: false }); else reject(new Error('no verdict')); });
  });
}
/** Does nothing unless a scanner is configured. When one is, a file that can't be scanned is refused. */
export async function assertClean(buffer, name) {
  if (!scanning()) return;
  let result;
  try { result = await askClamav(buffer, { host: env.CLAMAV_HOST, port: env.CLAMAV_PORT }); }
  catch (err) {
    logger.error({ reason: err.message }, 'virus scanner unavailable');
    throw new AppError(503, 'SCANNER_UNAVAILABLE', 'The virus scanner is not answering, so nothing was stored. Try again later.');
  }
  if (!result.clean) throw new AppError(422, 'INFECTED', `${name} was refused because the virus scanner flagged it`);
}
