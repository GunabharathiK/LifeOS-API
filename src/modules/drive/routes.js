import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { validate } from '../../shared/validation.js';
import * as files from './files.js';
import { finishBody, folderParams, startBody } from './schemas.js';
import * as drive from './service.js';

export const router = Router();
const signIn = rateLimit({ windowMs: 15 * 60_000, limit: env.NODE_ENV === 'test' ? 1000 : 20, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again in 15 minutes.' } } });
router.get('/', async (req, res) => res.json(await drive.connection(req.user.id)));
router.post('/connect', signIn, validate({ body: startBody }), async (req, res) => res.json(await drive.start(req.user.id, req.valid.body.access)));
router.post('/connect/finish', signIn, validate({ body: finishBody }), async (req, res) => res.json(await drive.finish(req.user.id, req.valid.body)));
router.delete('/', async (req, res) => res.json(await drive.disconnect(req.user.id)));
router.get('/quota', async (req, res) => res.json(await drive.about(req.user.id)));
router.get('/count', async (req, res) => res.json(await files.count(req.user.id)));
router.get('/folders/:id/path', validate({ params: folderParams }), async (req, res) => res.json(await files.path(req.user.id, req.valid.params.id)));
