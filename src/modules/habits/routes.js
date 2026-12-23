import { Router } from 'express';
import { crudRouter } from '../../shared/crud.js';
import { idParams, rangeQuery, validate } from '../../shared/validation.js';
import { habitSchema, logBody } from './schemas.js';
import * as habits from './service.js';

export const router = Router();
router.get('/overview', async (req, res) => res.json(await habits.overview(req.user)));
router.get('/:id/days', validate({ params: idParams, query: rangeQuery(100) }), async (req, res) => res.json(await habits.month(req.user, req.valid.params.id, req.valid.query.from, req.valid.query.to)));
router.put('/:id/log', validate({ params: idParams, body: logBody }), async (req, res) => res.json(await habits.setLog(req.user, req.valid.params.id, req.valid.body)));
crudRouter(habits.habits, habitSchema, { router });
