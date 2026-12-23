import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';

const key = () => Buffer.from(env.TOKEN_ENCRYPTION_KEY, 'base64url');
/** `context` (the owner's id) is bound to the result, so a value copied to another account won't open. */
export function seal(text, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(String(context)));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), body].map((x) => (typeof x === 'string' ? x : x.toString('base64url'))).join('.');
}
export function open(sealed, context) {
  const [, iv, tag, body] = sealed.split('.').map((x) => Buffer.from(x, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key(), iv, { authTagLength: 16 }).setAAD(Buffer.from(String(context))).setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}
