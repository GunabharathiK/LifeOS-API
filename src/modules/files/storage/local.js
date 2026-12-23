import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { env } from '../../../config/env.js';

/** Private files on local disk, in STORAGE_DIR. */
const pathOf = (key) => {
  if (!/^[a-f\d]{24}\/[a-f\d-]{36}$/.test(key)) throw new Error('Invalid storage key');
  return path.join(env.STORAGE_DIR, key);
};
export async function put(key, buffer) {
  await fs.mkdir(path.dirname(pathOf(key)), { recursive: true, mode: 0o700 });
  await fs.writeFile(pathOf(key), buffer, { mode: 0o600, flag: 'wx' });
}
export const read = (key) => fs.readFile(pathOf(key));
/** Opens the file before returning, so a missing one is an error here and not halfway through a reply. */
export async function stream(key) { await fs.access(pathOf(key)); return createReadStream(pathOf(key)); }
export const remove = (key) => fs.rm(pathOf(key), { force: true });
