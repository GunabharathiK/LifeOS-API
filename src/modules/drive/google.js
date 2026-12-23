import { env } from '../../config/env.js';
import { AppError, badRequest, notFound } from '../../shared/errors.js';

/** Google's official OAuth 2.0 and Drive v3 addresses. Tests point these at a local stand-in. */
export const endpoints = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', revoke: 'https://oauth2.googleapis.com/revoke', drive: 'https://www.googleapis.com/drive/v3',
};
export const SCOPES = { read: 'https://www.googleapis.com/auth/drive.readonly', write: 'https://www.googleapis.com/auth/drive' };
export const redirectUri = () => env.GOOGLE_REDIRECT_URI ?? `${env.CLIENT_ORIGINS[0]}/files/drive/connect`;
const unreachable = () => new AppError(502, 'DRIVE_UNAVAILABLE', "Google Drive isn't answering. Try again in a moment.");

async function send(url, options) {
  try { return await fetch(url, { ...options, signal: options?.signal ?? AbortSignal.timeout(30_000) }); }
  catch { throw unreachable(); }
}
async function tokenRequest(params) {
  const res = await send(endpoints.token, { method: 'POST', body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }) });
  const body = await res.json().catch(() => ({}));
  if (res.ok && body.access_token) return body;
  if (res.status >= 500 || res.status === 429) throw unreachable();
  if (body.error === 'invalid_grant') throw new AppError(409, 'DRIVE_GRANT_ENDED', 'Google no longer accepts this connection');
  throw new AppError(502, 'DRIVE_SETUP', `Google refused the request${body.error ? ` (${String(body.error).slice(0, 60)})` : ''}. Check the Google settings on the server.`);
}
export const exchangeCode = (code, verifier) => tokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri() });
export const refresh = (token) => tokenRequest({ grant_type: 'refresh_token', refresh_token: token });
export async function revoke(token) {
  try { return (await send(endpoints.revoke, { method: 'POST', body: new URLSearchParams({ token }) })).ok; } catch { return false; }
}

const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const BUSY = ['rateLimitExceeded', 'userRateLimitExceeded'];
/** Turns Google's error into one of ours. 401 is left for the caller, which gets a new token and tries again. */
async function toError(res) {
  const { error } = await res.json().catch(() => ({}));
  const reason = error?.errors?.[0]?.reason ?? error?.status;
  if (res.status === 401) return Object.assign(new AppError(409, 'DRIVE_RECONNECT', 'Google Drive needs to be connected again'), { expired: true });
  if (res.status === 404) return notFound('Google Drive file');
  if (reason === 'exportSizeLimitExceeded') return new AppError(413, 'TOO_LARGE', 'Google can only convert files up to 10 MB. Open it in Google Drive instead.');
  if (reason === 'accessNotConfigured' || reason === 'SERVICE_DISABLED') return new AppError(502, 'DRIVE_SETUP', 'The Google Drive API is not turned on for this Google Cloud project');
  if (res.status === 429 || BUSY.includes(reason)) return Object.assign(new AppError(429, 'DRIVE_BUSY', 'Google Drive is limiting requests. Wait a minute and try again.'), { retry: true });
  if (res.status === 403) return new AppError(403, 'DRIVE_FORBIDDEN', "Your Google account isn't allowed to do that to this file");
  if (res.status >= 500) return Object.assign(unreachable(), { retry: true });
  return badRequest('Google Drive did not accept this request');
}
/** Calls the Drive API. Returns JSON, or the response itself when `raw` is set. Temporary failures are retried for reads. */
export async function drive(accessToken, path, { method = 'GET', query = {}, body, raw } = {}) {
  const url = new URL(endpoints.drive + path);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  for (let attempt = 0; ; attempt += 1) {
    // A download may take long, so only the wait for its first byte is limited.
    const stop = new AbortController(); const timer = setTimeout(() => stop.abort(), 30_000);
    let res;
    try { res = await send(url, { method, signal: stop.signal, headers: { Authorization: `Bearer ${accessToken}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }); }
    finally { clearTimeout(timer); }
    if (res.ok) return raw ? res : res.status === 204 ? null : res.json();
    const err = await toError(res);
    if (!err.retry || method !== 'GET' || attempt >= 2) throw err;
    await wait(400 * 2 ** attempt + Math.random() * 200);
  }
}
