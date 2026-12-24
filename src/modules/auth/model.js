import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { defineModel, ObjectId } from '../../shared/model.js';

const schema = new mongoose.Schema({
  name: { type: String, required: true },
  // Ten digits, without the country code. Sparse, so an account that has no number yet doesn't block the index.
  phone: { type: String, required: true, unique: true, sparse: true },
  passwordHash: { type: String, required: true, select: false },
  tokenVersion: { type: Number, default: 0 },
  timezone: { type: String, default: env.DEFAULT_TIMEZONE },
  preferences: {
    currency: { type: String, default: 'INR' },
    defaultReminderTime: { type: String, default: '09:00' },
    budgetWarnPercent: { type: Number, default: 80 },
    outfitRepeatDays: { type: Number, default: 7 },
    notifications: {
      inApp: { type: Boolean, default: true },
      push: { type: Boolean, default: true },
      quietFrom: { type: String, default: null },
      quietTo: { type: String, default: null },
      mutedModules: { type: [String], default: [] },
    },
  },
}, { timestamps: true, collection: 'users' });

export const User = mongoose.models.User ?? mongoose.model('User', schema);

/** A device that can log in with a fingerprint or face. Holds a public key, never anything biometric. */
export const Passkey = defineModel('Passkey', 'passkeys', {
  name: { type: String, required: true },
  rpID: { type: String, required: true }, // the web address it belongs to
  credentialId: { type: String, required: true, unique: true },
  publicKey: { type: Buffer, required: true },
  counter: { type: Number, default: 0 },
  transports: { type: [String], default: [] },
  lastUsedAt: { type: Date, default: null },
});
const challenge = new mongoose.Schema({
  challenge: { type: String, required: true, unique: true },
  purpose: { type: String, enum: ['add', 'login'], required: true },
  userId: { type: ObjectId, default: null }, // unknown until a login succeeds
  expiresAt: { type: Date, required: true },
}, { collection: 'passkeyChallenges' });
challenge.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const PasskeyChallenge = mongoose.models.PasskeyChallenge ?? mongoose.model('PasskeyChallenge', challenge);
