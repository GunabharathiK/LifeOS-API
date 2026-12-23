import { Router } from 'express';
import { env } from '../../config/env.js';
import { idParams, validate } from '../../shared/validation.js';
import { pushConfigured } from './push.js';
import { actionBody, snoozeBody, subscribeBody, unsubscribeBody } from './schemas.js';
import * as service from './service.js';

export const router = Router();
router.get('/', async (req, res) => res.json(await service.list(req.user)));
router.post('/read-all', async (req, res) => { await service.readAll(req.user); res.status(204).end(); });
router.post('/snooze-task', validate({ body: snoozeBody }), async (req, res) => res.status(201).json(await service.snoozeTask(req.user, req.valid.body)));
router.post('/:id/action', validate({ params: idParams, body: actionBody }), async (req, res) =>
  res.json(await service.act(req.user, req.valid.params.id, req.valid.body)));
router.get('/push', (_req, res) => res.json({ configured: pushConfigured(), publicKey: env.VAPID_PUBLIC_KEY ?? null }));
router.post('/push', validate({ body: subscribeBody }), async (req, res) => {
  await service.subscribe(req.user, req.valid.body);
  res.status(204).end();
});
router.delete('/push', validate({ body: unsubscribeBody }), async (req, res) => { await service.unsubscribe(req.user, req.valid.body.endpoint); res.status(204).end(); });
router.post('/push/test', async (req, res) => res.json({ sent: await service.testPush(req.user) }));
