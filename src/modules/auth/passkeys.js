import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { env } from '../../config/env.js';
import { emit } from '../../shared/bus.js';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { Passkey, PasskeyChallenge, User } from './model.js';
import { verifyPassword } from './service.js';

/**
 * Fingerprint and face login. The biometric check happens on the device, which then signs a one-time challenge.
 * The server only ever holds a public key.
 */
const CHALLENGE_MS = 5 * 60_000;
const refused = () => new AppError(401, 'PASSKEY_FAILED', "That fingerprint or face login didn't work. Use your password instead.");

/** A passkey belongs to one web address, so it is made and checked for the address the browser is on. */
function site(origin) {
  if (!env.CLIENT_ORIGINS.includes(origin)) throw badRequest('Fingerprint login is not available from this address');
  return { origin, rpID: new URL(origin).hostname };
}
const remember = (challenge, purpose, userId = null) => PasskeyChallenge.create({ challenge, purpose, userId, expiresAt: new Date(Date.now() + CHALLENGE_MS) });
/** Deleted as it is read, so an answer can't be used twice. */
const redeem = (purpose, userId = null) => async (challenge) => !!(await PasskeyChallenge.findOneAndDelete({ challenge, purpose, userId, expiresAt: { $gt: new Date() } }));

export const anyPasskeys = async () => !!(await Passkey.exists({}));
export const list = (userId) => Passkey.find({ userId }).sort({ createdAt: 1 }).select('name createdAt lastUsedAt');
export const ownsPasskey = async (userId, credentialId) => !!(await Passkey.exists({ userId, credentialId }));
export async function remove(userId, id) {
  const key = await Passkey.findOneAndDelete({ _id: id, userId });
  if (!key) throw notFound('Device');
  await emit('passkey.removed', { userId, credentialId: key.credentialId });
}

/** Needs the password again, so a phone left unlocked can't be used to add someone else's fingerprint. */
export async function startAdding(user, password, origin) {
  const { rpID } = site(origin);
  if (!(await verifyPassword(user.id, password))) throw badRequest('Password is incorrect', [{ field: 'password', message: 'Password is incorrect' }]);
  const known = await Passkey.find({ userId: user.id, rpID });
  const options = await generateRegistrationOptions({
    rpName: 'My Life Organizer', rpID, userID: new TextEncoder().encode(user.id), userName: user.phone, userDisplayName: user.name, attestationType: 'none',
    extensions: { prf: {} }, // lets the vault ask this passkey for a secret that never leaves the browser
    excludeCredentials: known.map((k) => ({ id: k.credentialId, transports: k.transports })),
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
  });
  await remember(options.challenge, 'add', user.id);
  return options;
}
export async function finishAdding(user, { name, response }, origin) {
  const { rpID } = site(origin);
  let result;
  try { result = await verifyRegistrationResponse({ response, expectedChallenge: redeem('add', user.id), expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true }); }
  catch { throw badRequest("This device couldn't be added. Try again."); }
  if (!result.verified) throw badRequest("This device couldn't be added. Try again.");
  const { credential } = result.registrationInfo;
  return Passkey.create({ userId: user.id, name, rpID, credentialId: credential.id, publicKey: Buffer.from(credential.publicKey), counter: credential.counter, transports: response.response.transports ?? [] });
}
export async function startLogin(origin) {
  const { rpID } = site(origin);
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
  await remember(options.challenge, 'login');
  return options;
}
export async function finishLogin(response, origin) {
  const { rpID } = site(origin);
  const key = await Passkey.findOne({ credentialId: response.id, rpID });
  if (!key) throw refused();
  let result;
  try {
    result = await verifyAuthenticationResponse({ response, expectedChallenge: redeem('login'), expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: key.credentialId, publicKey: new Uint8Array(key.publicKey), counter: key.counter, transports: key.transports } });
  } catch { throw refused(); }
  const user = result.verified && await User.findById(key.userId);
  if (!user) throw refused();
  await key.set({ counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() }).save();
  return user;
}
