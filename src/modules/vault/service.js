import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { on } from '../../shared/bus.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import { withTransaction } from '../../config/db.js';
import { ownsPasskey, verifyPassword } from '../auth/index.js';
import { VaultAuditLog, VaultCategory, VaultRecord, VaultSettings } from './model.js';

const SESSION_MS = 12 * 3600_000;
const MAX_SESSIONS = 10;
const MAX_RECORDS = 5000;
const MAX_DEVICES = 10;
const FREE_ATTEMPTS = 5;
const sha256 = (v) => createHash('sha256').update(v).digest('hex');
const same = (a, b) => timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const audit = (userId, event, extra, session) => VaultAuditLog.create([{ userId, event, ...extra }], { session });
const tooMany = (until) => {
  const s = Math.max(1, Math.ceil((until - Date.now()) / 1000));
  return new AppError(429, 'VAULT_BLOCKED', `Too many wrong attempts. Try again in ${s < 60 ? `${s} seconds` : `${Math.ceil(s / 60)} minutes`}.`);
};
export const locked = () => new AppError(423, 'VAULT_LOCKED', 'The vault is locked');

async function settingsOf(userId) {
  const s = await VaultSettings.findOne({ userId });
  if (!s) throw notFound('Vault');
  return s;
}
const hashMaster = ({ proof, ...rest }) => ({ ...rest, proofHash: sha256(proof) });
const newSession = () => {
  const token = randomBytes(32).toString('base64url');
  return { token, session: { tokenHash: sha256(token), expiresAt: new Date(Date.now() + SESSION_MS) } };
};

/** What the lock screen needs. The wrapped keys are not included: they are handed out only after a correct proof. */
export async function status(userId) {
  const s = await VaultSettings.findOne({ userId });
  return s ? { initialized: true, kdf: s.master.kdf, hasRecovery: !!s.recovery, autoLockMinutes: s.autoLockMinutes, devices: s.devices.map(({ credentialId, name, salt }) => ({ credentialId, name, salt })) } : { initialized: false };
}
export async function setup(userId, { master, recovery, autoLockMinutes }) {
  const { token, session } = newSession();
  // The unique index on userId decides if two set-ups race.
  try { await VaultSettings.create({ userId, master: hashMaster(master), recovery: recovery && hashMaster(recovery), autoLockMinutes, sessions: [session] }); }
  catch (err) { throw err?.code === 11000 ? conflict('VAULT_EXISTS', 'The vault is already set up') : err; }
  await audit(userId, 'vault.created');
  return { token };
}

/** Counts the try and sets any wait in one atomic step, before checking it, so parallel guesses can't slip past the limit. */
const countTry = [
  { $set: { failedAttempts: { $add: ['$failedAttempts', 1] } } },
  { $set: { blockedUntil: { $cond: [{ $gte: ['$failedAttempts', FREE_ATTEMPTS] },
    { $add: ['$$NOW', { $min: [{ $multiply: [30_000, { $pow: [2, { $min: [{ $subtract: ['$failedAttempts', FREE_ATTEMPTS] }, 10] }] }] }, 15 * 60_000] }] }, null] } } },
];
const WRONG = { master: 'Master password is incorrect', recovery: 'That recovery key is not correct', device: 'Fingerprint unlock no longer works on this device. Use your master password, then turn it on again.' };
const deviceOf = (s, credentialId) => s.devices.find((d) => d.credentialId === credentialId);
async function checkProof(userId, method, proof, credentialId) {
  const s = await VaultSettings.findOneAndUpdate(
    { userId, $or: [{ blockedUntil: null }, { blockedUntil: { $lte: new Date() } }] }, countTry, { returnDocument: 'after', timestamps: false, updatePipeline: true });
  if (!s) throw tooMany((await settingsOf(userId)).blockedUntil ?? new Date());
  const expected = (method === 'device' ? deviceOf(s, credentialId) : s[method])?.proofHash;
  if (expected && same(expected, sha256(proof))) {
    await VaultSettings.updateOne({ _id: s._id }, { $set: { failedAttempts: 0, blockedUntil: null } }, { timestamps: false });
    return s;
  }
  await audit(userId, 'vault.unlock_failed');
  throw new AppError(403, 'BAD_MASTER_PASSWORD', WRONG[method]);
}
/** With a credentialId the proof comes from that device's fingerprint secret, otherwise from the master password. */
export async function unlock(userId, { proof, credentialId }) {
  const s = await checkProof(userId, credentialId ? 'device' : 'master', proof, credentialId);
  const { token, session } = newSession();
  const live = s.sessions.filter((x) => x.expiresAt > new Date()).slice(1 - MAX_SESSIONS);
  await VaultSettings.updateOne({ _id: s._id }, { $set: { sessions: [...live, session] } }, { timestamps: false });
  await audit(userId, 'vault.unlocked');
  return { token, key: credentialId ? deviceOf(s, credentialId).key : s.master.keys.vault };
}
/** Hands out both wrapped keys: to reveal or save a PIN, change the password, restore, or recover. */
export const verify = async (userId, { method, proof }) => ({ keys: (await checkProof(userId, method, proof))[method].keys });

export async function requireVault(req, _res, next) {
  const token = req.get('x-vault-token');
  const s = token && token.length < 100 ? await VaultSettings.findOne({ userId: req.user.id, sessions: { $elemMatch: { tokenHash: sha256(token), expiresAt: { $gt: new Date() } } } }) : null;
  if (!s) throw locked();
  req.vaultTokenHash = sha256(token);
  next();
}
export async function lock(userId, tokenHash, reason) {
  await VaultSettings.updateOne({ userId }, { $pull: { sessions: { tokenHash } } }, { timestamps: false });
  await audit(userId, 'vault.locked', { reason });
}
export async function changeMaster(userId, { method, proof, master }) {
  const s = await checkProof(userId, method, proof);
  const { token, session } = newSession();
  // Replacing the session list locks the vault everywhere else. Fingerprints go too: one may have been added with the old password.
  await VaultSettings.updateOne({ _id: s._id }, { $set: { master: hashMaster(master), sessions: [session], devices: [] } });
  await audit(userId, 'vault.password_changed');
  return { token };
}
export async function changeRecovery(userId, { proof, recovery }) {
  const s = await checkProof(userId, 'master', proof);
  await VaultSettings.updateOne({ _id: s._id }, { $set: { recovery: recovery && hashMaster(recovery) } });
  await audit(userId, 'vault.recovery_changed');
}
/** Needs the master password, so an open vault on an unattended phone isn't enough to add a fingerprint. */
export async function addDevice(userId, { proof, device }) {
  const s = await checkProof(userId, 'master', proof);
  if (!(await ownsPasskey(userId, device.credentialId))) throw badRequest('Add this device under Settings, Fingerprint and face login, first');
  const others = s.devices.filter((d) => d.credentialId !== device.credentialId);
  if (others.length >= MAX_DEVICES) throw conflict('TOO_MANY_DEVICES', `At most ${MAX_DEVICES} devices can open the vault with a fingerprint`);
  await VaultSettings.updateOne({ _id: s._id }, { $set: { devices: [...others, hashMaster(device)] } });
  await audit(userId, 'vault.device_added');
}
export async function removeDevice(userId, credentialId) {
  const r = await VaultSettings.updateOne({ userId, 'devices.credentialId': credentialId }, { $pull: { devices: { credentialId } } });
  if (r.modifiedCount) await audit(userId, 'vault.device_removed');
}
// Removing a lost phone in Settings also stops it from opening the vault.
on('passkey.removed', ({ userId, credentialId }) => removeDevice(userId, credentialId));
export const updateSettings = (userId, patch) => VaultSettings.updateOne({ userId }, { $set: patch });

/** The only way on without the master password or recovery key: everything encrypted is deleted. */
export async function erase(user, password) {
  await settingsOf(user.id);
  if (!(await verifyPassword(user.id, password))) throw new AppError(400, 'BAD_PASSWORD', 'LifeOS password is incorrect');
  await withTransaction(async (session) => {
    for (const M of [VaultRecord, VaultCategory, VaultSettings]) await M.deleteMany({ userId: user.id }, { session });
    await audit(user.id, 'vault.erased', {}, session);
  });
}

export async function listRecords(userId) {
  const [records, categories] = await Promise.all([VaultRecord.find({ userId }).sort({ updatedAt: -1 }), VaultCategory.find({ userId }).sort({ createdAt: 1 })]);
  return { records, categories };
}
export async function createRecord(userId, { id, ...data }) {
  if (await VaultRecord.countDocuments({ userId }) >= MAX_RECORDS) throw conflict('VAULT_FULL', `The vault holds at most ${MAX_RECORDS} records`);
  const doc = await VaultRecord.create({ _id: id, userId, ...data });
  await audit(userId, 'record.created', { recordType: doc.type, recordId: id });
  return doc;
}
export async function updateRecord(userId, id, { payload, revision }) {
  const doc = await VaultRecord.findOneAndUpdate({ _id: id, userId, revision }, { $set: { payload }, $inc: { revision: 1 } }, { returnDocument: 'after' });
  if (!doc) {
    if (await VaultRecord.exists({ _id: id, userId })) throw conflict('STALE', 'This record was changed in another window. Lock and unlock the vault to load the latest version.');
    throw notFound();
  }
  await audit(userId, 'record.updated', { recordType: doc.type, recordId: id });
  return doc;
}
/** Metadata changes leave updatedAt alone, so "updated" always means the content. */
async function setMeta(userId, id, patch) {
  const doc = await VaultRecord.findOneAndUpdate({ _id: id, userId }, { $set: patch }, { returnDocument: 'after', timestamps: false });
  if (!doc) throw notFound();
  return doc;
}
export const setFavorite = (userId, id, favorite) => setMeta(userId, id, { favorite });
export const markAccessed = (userId, id) => setMeta(userId, id, { lastAccessedAt: new Date() });
export async function removeRecord(userId, id) {
  const doc = await VaultRecord.findOneAndDelete({ _id: id, userId });
  if (!doc) throw notFound();
  await audit(userId, 'record.deleted', { recordType: doc.type, recordId: id });
}

export async function createCategory(userId, { id, payload }) {
  if (await VaultCategory.countDocuments({ userId }) >= 500) throw conflict('VAULT_FULL', 'The vault holds at most 500 categories');
  return VaultCategory.create({ _id: id, userId, payload });
}
export async function updateCategory(userId, id, { payload }) {
  const doc = await VaultCategory.findOneAndUpdate({ _id: id, userId }, { $set: { payload } }, { returnDocument: 'after' });
  if (!doc) throw notFound('Category');
  return doc;
}
export async function removeCategory(userId, id) {
  if (!(await VaultCategory.findOneAndDelete({ _id: id, userId }))) throw notFound('Category');
}

export const listAudit = (userId, limit) => VaultAuditLog.find({ userId }).sort({ createdAt: -1, _id: -1 }).limit(limit);

/** Everything needed to open the backup with its master password, still encrypted. No proof hashes, no recovery key wrap. */
export async function backup(userId, { proof }) {
  const s = await checkProof(userId, 'master', proof);
  const { records, categories } = await listRecords(userId);
  await audit(userId, 'backup.created', { count: records.length });
  return {
    format: 'lifeos-vault-backup', version: 1, createdAt: new Date().toISOString(), kdf: s.master.kdf, keys: s.master.keys,
    records: records.map((r) => ({ id: r.id, type: r.type, payload: r.payload, favorite: r.favorite, createdAt: r.createdAt, updatedAt: r.updatedAt })),
    categories: categories.map((c) => ({ id: c.id, payload: c.payload })),
  };
}
/** Records arrive already encrypted for this vault. Existing ones are kept unless `replace` is set. Safe to run again. */
export async function restore(userId, { records, categories, replace, total }) {
  if (await VaultRecord.countDocuments({ userId, _id: { $nin: records.map((r) => r.id) } }) + records.length > MAX_RECORDS) throw conflict('VAULT_FULL', `The vault holds at most ${MAX_RECORDS} records`);
  const now = new Date();
  for (const { id, createdAt, updatedAt, type, payload, favorite } of records) {
    const dates = { createdAt: new Date(createdAt), updatedAt: new Date(updatedAt) };
    const made = await VaultRecord.updateOne({ _id: id, userId }, { $setOnInsert: { type, payload, favorite, revision: 1, lastAccessedAt: null, ...dates } }, { upsert: true, timestamps: false });
    if (!made.upsertedCount && replace) await VaultRecord.updateOne({ _id: id, userId }, { $set: { type, payload, favorite, updatedAt: now }, $inc: { revision: 1 } }, { timestamps: false });
  }
  for (const { id, payload } of categories) {
    await VaultCategory.updateOne({ _id: id, userId }, { $setOnInsert: { createdAt: now, updatedAt: now, ...(!replace && { payload }) }, ...(replace && { $set: { payload } }) }, { upsert: true, timestamps: false });
  }
  if (total !== null) await audit(userId, 'backup.restored', { count: total });
}
