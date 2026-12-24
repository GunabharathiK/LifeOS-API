import { z } from 'zod';
import { objectId } from '../../shared/validation.js';
import { RECORD_TYPES } from './model.js';

// Strict everywhere: a field that isn't on the list, such as a stray plaintext one, is refused instead of stored.
const base64 = (bytes) => { const chars = Math.ceil(bytes / 3) * 4; return z.string().length(chars).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Invalid encoding'); };
const blob = z.strictObject({
  v: z.literal(1), salt: base64(32), iv: base64(12),
  ct: z.string().min(24).max(400_000).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Invalid encoding'),
});
const keys = z.strictObject({ vault: blob, pin: blob });
const proof = base64(32);
// The floor stops a faulty client from creating a weakly protected vault.
const kdf = z.strictObject({ algorithm: z.literal('argon2id'), t: z.number().int().min(3).max(20), m: z.number().int().min(65_536).max(1_048_576), p: z.number().int().min(1).max(4), salt: base64(32) });
const master = z.strictObject({ kdf, proof, keys });
const recovery = z.strictObject({ proof, keys }).nullable();
const autoLockMinutes = z.number().int().min(1).max(60);
const type = z.enum(RECORD_TYPES);
const method = z.enum(['master', 'recovery']);

export const setupSchema = z.strictObject({ master, recovery, autoLockMinutes });
const credentialId = z.string().min(1).max(1400).regex(/^[\w-]+$/);
export const unlockSchema = z.strictObject({ proof, credentialId: credentialId.optional() });
export const deviceSchema = z.strictObject({ proof, device: z.strictObject({ credentialId, name: z.string().trim().min(1).max(60), salt: base64(32), proof, key: blob }) });
export const deviceRemoveSchema = z.strictObject({ credentialId });
export const proofSchema = z.strictObject({ proof });
export const verifySchema = z.strictObject({ method, proof });
export const masterSchema = z.strictObject({ method, proof, master });
export const recoverySchema = z.strictObject({ proof, recovery });
export const settingsSchema = z.strictObject({ autoLockMinutes });
export const lockSchema = z.strictObject({ reason: z.enum(['manual', 'inactivity', 'left']) });
export const eraseSchema = z.strictObject({ password: z.string().min(1, 'Enter your LifeOS password').max(200) });

export const recordCreateSchema = z.strictObject({ id: objectId, type, payload: blob, favorite: z.boolean() });
export const recordUpdateSchema = z.strictObject({ payload: blob, revision: z.number().int().min(1) });
export const favoriteSchema = z.strictObject({ favorite: z.boolean() });
export const categoryCreateSchema = z.strictObject({ id: objectId, payload: blob });
export const categoryUpdateSchema = z.strictObject({ payload: blob });

const when = z.iso.datetime();
export const restoreSchema = z.strictObject({
  replace: z.boolean(),
  records: z.array(z.strictObject({ id: objectId, type, payload: blob, favorite: z.boolean(), createdAt: when, updatedAt: when })).max(500),
  categories: z.array(z.strictObject({ id: objectId, payload: blob })).max(500),
  // Sent with the last batch, so one restore makes one history entry.
  total: z.number().int().min(0).max(5000).nullable(),
});
export const auditQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });
