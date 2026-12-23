import { defineModel } from '../../shared/model.js';

/** The refresh token is AES-256-GCM encrypted (see secrets.js). Access tokens are kept in memory only. */
export const ConnectedAccount = defineModel('ConnectedStorageAccount', 'connected_storage_accounts', {
  provider: { type: String, enum: ['google_drive'], default: 'google_drive' },
  email: { type: String, required: true }, displayName: { type: String, default: '' },
  access: { type: String, enum: ['read', 'write'], required: true },
  status: { type: String, enum: ['connected', 'expired'], default: 'connected' },
  refreshToken: { type: String, default: null, select: false },
}, (s) => s.index({ userId: 1, provider: 1 }, { unique: true }));

/** One sign-in attempt at Google. Used once, for ten minutes at most. */
export const OAuthAttempt = defineModel('DriveOAuthAttempt', 'drive_oauth_attempts', {
  stateHash: { type: String, required: true }, verifier: { type: String, required: true }, access: { type: String, enum: ['read', 'write'], required: true }, expiresAt: { type: Date, required: true },
}, (s) => { s.index({ stateHash: 1 }, { unique: true }); s.index({ expiresAt: 1 }, { expireAfterSeconds: 0 }); });
