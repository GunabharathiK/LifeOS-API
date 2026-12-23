import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';

/** A small local stand-in for Google's sign-in and the Drive v3 API. It checks what Google would: PKCE, secrets, scopes and tokens. */
const FOLDER = 'application/vnd.google-apps.folder'; const DOC = 'application/vnd.google-apps.document';
const READ = 'https://www.googleapis.com/auth/drive.readonly'; const WRITE = 'https://www.googleapis.com/auth/drive';
export const CLIENT = { id: 'test-client', secret: 'test-secret' };

export async function startGoogle() {
  const s = { email: 'drive.owner@example.com', files: new Map(), codes: new Map(), refresh: new Map(), access: new Map(), log: [], tokenCalls: 0, down: false, deny: false, pageSize: null };
  const add = (id, name, mimeType, more = {}) => { const f = { id, name, mimeType, parents: ['root'], trashed: false, starred: false, ownedByMe: true, createdTime: '2026-01-05T00:00:00.000Z', modifiedTime: '2026-01-05T00:00:00.000Z', content: '', ...more }; s.files.set(id, f); return f; };
  s.add = add;
  const capabilities = (f) => ({ canRename: f.ownedByMe, canMoveItemWithinDrive: f.ownedByMe, canCopy: f.mimeType !== FOLDER, canTrash: f.ownedByMe, canUntrash: f.ownedByMe, canDelete: f.ownedByMe, canDownload: !f.locked, canEdit: f.ownedByMe });
  const show = ({ content, locked, ...f }) => ({ ...f, webViewLink: `https://drive.google.com/file/d/${f.id}/view`, owners: [{ displayName: f.ownedByMe ? 'Me' : 'Ravi' }], capabilities: capabilities({ ...f, locked }), ...(!f.mimeType.includes('google-apps') && { size: String(Buffer.byteLength(content)), quotaBytesUsed: String(Buffer.byteLength(content)) }) });
  /** Turns a Drive search into a check. Anything it doesn't know is an error, so a malformed search fails the test. */
  const matcher = (q) => {
    const VALUE = "'((?:[^'\\\\]|\\\\.)*)'"; const un = (v) => v.replace(/\\(.)/g, '$1');
    const js = q.replace(new RegExp(`${VALUE} in (parents|owners)|(name|mimeType) (contains|=|!=) ${VALUE}|(createdTime) (>=|<) ${VALUE}|(trashed|starred|sharedWithMe) = (true|false)|\\b(and|or|not)\\b|[()\\s]+|(.)`, 'g'), (all, v, list, field, op, v2, time, op2, v3, flag, bool, word, bad) => {
      if (bad) throw new Error(`Unknown search near: ${q}`);
      if (list === 'parents') return `(f.parents||[]).includes(${JSON.stringify(un(v))})`;
      if (list) return 'f.ownedByMe';
      if (field) { const x = JSON.stringify(un(v2)); return op === '=' ? `f.${field}===${x}` : op === '!=' ? `f.${field}!==${x}` : field === 'name' ? `f.name.toLowerCase().split(/[\\s_-]+/).some(w=>w.startsWith(${x}.toLowerCase()))||f.name.toLowerCase().startsWith(${x}.toLowerCase())` : `f.mimeType.startsWith(${x})`; }
      if (time) return `f.${time}${op2}${JSON.stringify(v3)}`;
      if (flag) return flag === 'sharedWithMe' ? `!f.ownedByMe===${bool}` : `f.${flag}===${bool}`;
      return word ? { and: '&&', or: '||', not: '!' }[word] : all;
    });
    return new Function('f', `return ${js}`);
  };
  const order = (by) => (a, b) => { for (const part of by.split(',')) { const [k, d] = part.split(' '); const v = (f) => (k === 'folder' ? (f.mimeType === FOLDER ? 0 : 1) : k === 'name_natural' ? f.name.toLowerCase() : k === 'quotaBytesUsed' ? Buffer.byteLength(f.content) : f[k] ?? ''); if (v(a) !== v(b)) return (v(a) < v(b) ? -1 : 1) * (d ? -1 : 1); } return 0; };
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const url = new URL(req.url, 'http://x'); const p = url.searchParams;
    const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    const fail = (status, reason) => json(status, { error: { code: status, errors: [{ reason }] } });
    if (url.pathname === '/auth') { // stands in for Google's own account and permission screens
      if (p.get('client_id') !== CLIENT.id || p.get('response_type') !== 'code' || p.get('code_challenge_method') !== 'S256' || p.get('access_type') !== 'offline') return json(400, { error: 'invalid_request' });
      const back = new URL(p.get('redirect_uri')); back.searchParams.set('state', p.get('state'));
      if (s.deny) back.searchParams.set('error', 'access_denied');
      else { const code = randomUUID(); s.codes.set(code, { challenge: p.get('code_challenge'), scope: p.get('scope'), redirect: p.get('redirect_uri') }); back.searchParams.set('code', code); }
      res.writeHead(302, { location: back.toString() }); return res.end();
    }
    if (url.pathname === '/token') {
      s.tokenCalls += 1; const f = new URLSearchParams(body);
      if (f.get('client_id') !== CLIENT.id || f.get('client_secret') !== CLIENT.secret) return json(401, { error: 'invalid_client' });
      let scope; let refresh;
      if (f.get('grant_type') === 'authorization_code') {
        const c = s.codes.get(f.get('code')); s.codes.delete(f.get('code'));
        if (!c || c.redirect !== f.get('redirect_uri') || createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') !== c.challenge) return json(400, { error: 'invalid_grant' });
        scope = s.partial ? 'openid' : c.scope; refresh = `refresh-${randomUUID()}`; s.refresh.set(refresh, scope);
      } else { scope = s.refresh.get(f.get('refresh_token')); if (!scope) return json(400, { error: 'invalid_grant' }); }
      const token = `access-${randomUUID()}`; s.access.set(token, scope);
      return json(200, { access_token: token, expires_in: 3600, token_type: 'Bearer', scope, ...(refresh && { refresh_token: refresh }) });
    }
    if (url.pathname === '/revoke') { const t = new URLSearchParams(body).get('token'); const known = s.refresh.delete(t) || s.access.delete(t); s.access.clear(); return json(known ? 200 : 400, {}); }
    s.log.push(`${req.method} ${url.pathname}`);
    if (s.down) return fail(503, 'backendError');
    const scope = s.access.get(req.headers.authorization?.replace('Bearer ', ''));
    if (!scope) return fail(401, 'authError');
    if (req.method !== 'GET' && scope !== WRITE) return fail(403, 'insufficientPermissions');
    const path = url.pathname.replace('/drive/v3', '');
    if (path === '/about') return json(200, { user: { displayName: 'Drive Owner', emailAddress: s.email }, storageQuota: { limit: '16106127360', usage: '5368709120', usageInDrive: '4294967296', usageInDriveTrash: '1048576' } });
    if (path === '/files') {
      const all = [...s.files.values()].filter((f) => f.id !== 'root').filter(matcher(p.get('q') ?? 'trashed = false'));
      if (p.get('orderBy')) all.sort(order(p.get('orderBy')));
      const size = s.pageSize ?? Number(p.get('pageSize')); const from = Number(p.get('pageToken') ?? 0);
      return json(200, { files: all.slice(from, from + size).map(show), ...(from + size < all.length && { nextPageToken: String(from + size) }) });
    }
    const [, , id, verb] = path.split('/'); const f = s.files.get(decodeURIComponent(id));
    if (!f) return fail(404, 'notFound');
    if (verb === 'copy') return json(200, show(add(`copy-${randomUUID()}`, JSON.parse(body).name ?? f.name, f.mimeType, { content: f.content })));
    if (verb === 'export') { if (f.mimeType !== DOC) return fail(400, 'badRequest'); res.writeHead(200, { 'content-type': p.get('mimeType') }); return res.end(`%PDF-1.4 exported ${f.name}\n%%EOF`); }
    if (req.method === 'DELETE') { s.files.delete(f.id); res.writeHead(204); return res.end(); }
    if (req.method === 'PATCH') { Object.assign(f, JSON.parse(body || '{}')); if (p.get('removeParents')) f.parents = f.parents.filter((x) => x !== p.get('removeParents')); if (p.get('addParents')) f.parents.push(p.get('addParents')); }
    if (p.get('alt') === 'media') { res.writeHead(200, { 'content-type': f.mimeType }); return res.end(f.content); }
    return json(200, show(f));
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  const base = `http://127.0.0.1:${server.address().port}`;
  add('root', 'My Drive', FOLDER, { parents: undefined });
  return { ...s, state: s, add, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }), endpoints: { authorize: `${base}/auth`, token: `${base}/token`, revoke: `${base}/revoke`, drive: `${base}/drive/v3` }, READ, WRITE, FOLDER, DOC };
}
