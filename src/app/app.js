import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { on } from '../shared/bus.js';
import { errorHandler, notFound } from '../shared/errors.js';
import { requiredText, validate } from '../shared/validation.js';
import { z } from 'zod';
import { csrfGuard, requireAuth } from '../modules/auth/index.js';
import auth from '../modules/auth/module.js';
import { modules } from './modules.js';

for (const m of modules) if (m.onUserCreated) on('user.created', m.onUserCreated);

export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.locals.modules = modules;
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: { directives: { imgSrc: ["'self'", 'data:', 'blob:'], frameSrc: ["'self'", 'blob:'], upgradeInsecureRequests: env.COOKIE_SECURE ? [] : null } } }));

  const api = Router();
  api.use(cors({ origin: env.CLIENT_ORIGINS, credentials: true }));
  api.use(rateLimit({ windowMs: 60_000, limit: env.NODE_ENV === 'test' ? 100_000 : env.API_RATE_LIMIT, standardHeaders: true, legacyHeaders: false }));
  api.use(express.json({ limit: '1mb' }), cookieParser(), csrfGuard);
  api.get('/health', (_req, res) => {
    const ok = mongoose.connection.readyState === 1;
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'database unavailable' });
  });
  api.use(auth.path, auth.router);
  api.use(requireAuth);
  api.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  api.get('/search', validate({ query: z.object({ q: requiredText('Search', 100) }) }), async (req, res) => {
    const groups = await Promise.all(modules.filter((m) => m.search).map(async (m) => ({ module: m.name, results: await m.search(req.user, req.valid.query.q) })));
    res.json(groups.filter((g) => g.results.length));
  });
  for (const m of modules) if (m.router) api.use(m.path, m.router);
  api.use(() => { throw notFound('Endpoint'); });
  app.use('/api', api);

  // In production the API also serves the built LifeOS-UI, so cookies stay same-origin.
  const dist = env.CLIENT_DIST;
  if (env.NODE_ENV === 'production' && fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false, setHeaders: (res, file) => {
      res.set('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache');
      // The vault's screenshot reader runs WebAssembly. Only its own worker may, and it can reach nothing but this server.
      if (/[\\/]assets[\\/]worker\.min-[\w-]+\.js$/.test(file)) res.set('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'");
    } }));
    app.get('/{*path}', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(dist, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
