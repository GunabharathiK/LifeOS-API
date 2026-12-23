import { randomUUID } from 'node:crypto';
import { env } from '../../../config/env.js';
import * as local from './local.js';

/**
 * Where file contents live. A driver is four functions: put(key, buffer), read(key), stream(key) and remove(key).
 * Each file remembers its driver, so files saved before a change of provider stay readable.
 * Keys are generated here and never contain anything from the user's file name.
 */
const drivers = { local: () => local, s3: () => import('./s3.js') };
export async function put(userId, buffer) {
  const at = { storage: env.FILES_STORAGE, storageKey: `${userId}/${randomUUID()}` };
  await (await drivers[at.storage]()).put(at.storageKey, buffer);
  return at;
}
const on = (method) => async ({ storage = 'local', storageKey }) => (await drivers[storage]())[method](storageKey);
export const read = on('read');
export const stream = on('stream');
export const remove = on('remove');
