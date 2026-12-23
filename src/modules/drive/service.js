import { createHash, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError, badRequest } from '../../shared/errors.js';
import * as activity from '../activity/index.js';
import * as google from './google.js';
import { ConnectedAccount, OAuthAttempt } from './model.js';
import { open, seal } from './secrets.js';

const hash = (s) => createHash('sha256').update(s).digest('base64url');
export const configured = () => !!env.GOOGLE_CLIENT_ID;
const reconnect = () => new AppError(409, 'DRIVE_RECONNECT', 'Google Drive needs to be connected again. The permission has expired or was removed.');
const log = (userId, action, summary) => activity.record(userId, { module: 'files', action, summary });

/** What the app may know about the connection. Tokens never leave this module. */
export async function connection(userId) {
  const a = await ConnectedAccount.findOne({ userId });
  return { configured: configured(), state: !configured() || !a ? 'none' : a.status, ...(a && { email: a.email, name: a.displayName, access: a.access, connectedAt: a.createdAt }) };
}
/** Starts Google's authorization code flow with PKCE. Returns the address of Google's own sign-in page. */
export async function start(userId, access) {
  if (!configured()) throw new AppError(409, 'DRIVE_NOT_SET_UP', 'Google Drive is not set up on this server yet. The steps are in docs/MY-FILES.md.');
  const state = randomBytes(32).toString('base64url'); const verifier = randomBytes(48).toString('base64url');
  const known = await ConnectedAccount.findOne({ userId });
  await OAuthAttempt.create({ userId, stateHash: hash(state), verifier: seal(verifier, userId), access, expiresAt: new Date(Date.now() + 10 * 60_000) });
  const url = new URL(google.endpoints.authorize);
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: google.redirectUri(), response_type: 'code', scope: google.SCOPES[access], state, code_challenge: hash(verifier), code_challenge_method: 'S256',
    access_type: 'offline', prompt: 'select_account consent', ...(known && { login_hint: known.email }), // consent is needed each time, or Google leaves out the refresh token
  });
  return { url: url.toString() };
}
/** Finishes sign-in. The attempt must have been started by this same signed-in person, and works once. */
export async function finish(userId, { code, state }) {
  const attempt = await OAuthAttempt.findOneAndDelete({ userId, stateHash: hash(state), expiresAt: { $gt: new Date() } });
  if (!attempt) throw badRequest('This Google sign-in has expired or was already used. Start again.');
  let tokens;
  try { tokens = await google.exchangeCode(code, open(attempt.verifier, userId)); }
  catch (err) { throw err.code === 'DRIVE_GRANT_ENDED' ? badRequest('Google did not accept this sign-in. Start again.') : err; }
  const granted = (tokens.scope ?? '').split(' ');
  if (!granted.includes(google.SCOPES[attempt.access])) { await google.revoke(tokens.access_token); throw badRequest('Access to Google Drive was not allowed, so nothing was connected. Start again and leave the Drive permission ticked.'); }
  if (!tokens.refresh_token) throw badRequest('Google did not give lasting access. Start again.');
  const { user } = await google.drive(tokens.access_token, '/about', { query: { fields: 'user(displayName,emailAddress)' } });
  const before = await ConnectedAccount.findOne({ userId }).select('+refreshToken');
  // Revoking ends the whole permission for one Google account, so only a different account's token is revoked.
  if (before?.refreshToken && before.email !== user.emailAddress) await google.revoke(readToken(before) ?? '');
  if (before) await before.deleteOne();
  const account = await ConnectedAccount.create({ userId, email: user.emailAddress, displayName: user.displayName ?? '', access: attempt.access, refreshToken: seal(tokens.refresh_token, userId) });
  remember(account.id, tokens);
  await log(userId, 'drive.connected', `Connected Google Drive (${attempt.access === 'write' ? 'viewing and changes' : 'viewing only'})`);
  return connection(userId);
}
function readToken(account) { try { return open(account.refreshToken, account.userId); } catch { return null; } } // null after TOKEN_ENCRYPTION_KEY changed
export async function disconnect(userId) {
  const account = await ConnectedAccount.findOne({ userId }).select('+refreshToken');
  if (!account) return { revoked: true };
  const token = configured() && account.refreshToken ? readToken(account) : null;
  await Promise.all([account.deleteOne(), OAuthAttempt.deleteMany({ userId })]);
  cache.delete(account.id);
  const revoked = token ? await google.revoke(token) : false;
  await log(userId, 'drive.disconnected', 'Disconnected Google Drive');
  return { revoked };
}

// ---- Access tokens: in memory only, renewed shortly before they end
const cache = new Map(); // account id -> { token, until } or { pending }
const remember = (id, t) => { cache.set(id, { token: t.access_token, until: Date.now() + (t.expires_in ?? 3600) * 1000 - 60_000 }); return t.access_token; };
async function renew(account) {
  const token = readToken(account);
  if (!token) { await expire(account); throw reconnect(); }
  try { return remember(account.id, await google.refresh(token)); }
  catch (err) { cache.delete(account.id); if (err.code !== 'DRIVE_GRANT_ENDED') throw err; await expire(account); throw reconnect(); }
}
const expire = (account) => { cache.delete(account.id); return ConnectedAccount.updateOne({ _id: account._id }, { status: 'expired', refreshToken: null }); };
async function tokenFor(account) {
  const held = cache.get(account.id);
  if (held?.token && held.until > Date.now()) return held.token;
  if (held?.pending) return held.pending; // several requests at once share one renewal
  const pending = renew(account);
  cache.set(account.id, { pending });
  return pending;
}
/** Runs a Drive API call as this person, renewing the token once if Google says it has ended. */
export async function call(userId, path, options = {}) {
  const account = await ConnectedAccount.findOne({ userId }).select('+refreshToken');
  if (!configured() || !account) throw new AppError(409, 'DRIVE_NOT_CONNECTED', 'Connect Google Drive first');
  if (account.status !== 'connected') throw reconnect();
  if (options.method && options.method !== 'GET' && account.access !== 'write') throw new AppError(403, 'DRIVE_READ_ONLY', 'LifeOS may only view your Google Drive. Allow changes in My Files settings first.');
  const token = await tokenFor(account);
  try { return await google.drive(token, path, options); }
  catch (err) {
    if (!err.expired) throw err;
    if (cache.get(account.id)?.token === token) cache.delete(account.id); // unless another request has renewed it already
    try { return await google.drive(await tokenFor(account), path, options); }
    catch (again) { if (again.expired) { await expire(account); throw reconnect(); } throw again; }
  }
}
export async function about(userId) {
  const { storageQuota: q = {} } = await call(userId, '/about', { query: { fields: 'storageQuota' } });
  const n = (v) => (v === undefined ? null : Number(v));
  const limit = n(q.limit); const used = n(q.usage); // Google leaves the limit out for unlimited accounts
  return { limit, used, usedInDrive: n(q.usageInDrive), usedInTrash: n(q.usageInDriveTrash), available: limit === null || used === null ? null : Math.max(0, limit - used) };
}
