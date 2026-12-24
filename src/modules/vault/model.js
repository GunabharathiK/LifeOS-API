import mongoose from 'mongoose';
import { defineModel } from '../../shared/model.js';

/** Every blob is AES-256-GCM output made in the browser. The server has no key that opens one. */
const Blob = new mongoose.Schema({
  v: { type: Number, required: true }, salt: { type: String, required: true }, iv: { type: String, required: true }, ct: { type: String, required: true },
}, { _id: false });
const Keys = new mongoose.Schema({ vault: { type: Blob, required: true }, pin: { type: Blob, required: true } }, { _id: false });

export const RECORD_TYPES = ['login', 'bank', 'note', 'wifi', 'other'];
export const AUDIT_EVENTS = [
  'vault.created', 'vault.unlocked', 'vault.unlock_failed', 'vault.locked', 'vault.erased', 'vault.password_changed', 'vault.recovery_changed', 'vault.device_added', 'vault.device_removed',
  'record.created', 'record.updated', 'record.deleted', 'backup.created', 'backup.restored',
];

export const VaultSettings = defineModel('VaultSettings', 'vault_settings', {
  // proofHash is a hash of a value derived from the password. It is never the password or a key.
  master: {
    kdf: { algorithm: { type: String, required: true }, t: { type: Number, required: true }, m: { type: Number, required: true }, p: { type: Number, required: true }, salt: { type: String, required: true } },
    proofHash: { type: String, required: true }, keys: { type: Keys, required: true },
  },
  recovery: { type: new mongoose.Schema({ proofHash: { type: String, required: true }, keys: { type: Keys, required: true } }, { _id: false }), default: null },
  // Fingerprint unlock. Wraps the vault key only: ATM PINs still need the master password. salt is not secret.
  devices: { type: [new mongoose.Schema({ credentialId: { type: String, required: true }, name: { type: String, required: true }, salt: { type: String, required: true }, proofHash: { type: String, required: true }, key: { type: Blob, required: true } }, { _id: false })], default: [] },
  autoLockMinutes: { type: Number, default: 5 },
  failedAttempts: { type: Number, default: 0 },
  blockedUntil: { type: Date, default: null },
  sessions: { type: [new mongoose.Schema({ tokenHash: String, expiresAt: Date }, { _id: false })], default: [] },
}, (s) => s.index({ userId: 1 }, { unique: true, name: 'one_vault_per_user' }));

/** _id is chosen in the browser because the encryption is bound to it. */
export const VaultRecord = defineModel('VaultRecord', 'vault_records', {
  type: { type: String, enum: RECORD_TYPES, required: true },
  payload: { type: Blob, required: true },
  favorite: { type: Boolean, default: false },
  revision: { type: Number, default: 1 },
  lastAccessedAt: { type: Date, default: null },
}, (s) => s.index({ userId: 1, updatedAt: -1 }));

export const VaultCategory = defineModel('VaultCategory', 'vault_categories', { payload: { type: Blob, required: true } });

/** Holds what happened, never what was in it. */
export const VaultAuditLog = defineModel('VaultAuditLog', 'vault_audit_logs', {
  event: { type: String, enum: AUDIT_EVENTS, required: true },
  recordType: { type: String, enum: [...RECORD_TYPES, null], default: null },
  recordId: { type: String, default: null },
  reason: { type: String, enum: ['manual', 'inactivity', 'left', null], default: null },
  count: { type: Number, default: null },
}, (s) => s.index({ userId: 1, createdAt: -1 }));
