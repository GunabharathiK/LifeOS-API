import { Router } from 'express';
import { crudRouter } from '../../shared/crud.js';
import { todayKey } from '../../shared/dates.js';
import { rangeQuery, validate } from '../../shared/validation.js';
import { dateParams, itemSchema, outfitSchema, planBody, weekBody, wornBody } from './schemas.js';
import * as wardrobe from './service.js';

export const router = Router();
router.use('/items', crudRouter(wardrobe.items, itemSchema));
router.use('/outfits', crudRouter(wardrobe.outfits, outfitSchema));
router.get('/worn', async (req, res) => res.json(await wardrobe.wornStats(req.user.id)));
router.get('/plans', validate({ query: rangeQuery(100) }), async (req, res) => res.json(await wardrobe.plansBetween(req.user.id, req.valid.query.from, req.valid.query.to)));
router.post('/plans/repeat', validate({ body: weekBody }), async (req, res) => res.status(201).json(await wardrobe.repeatPreviousWeek(req.user, req.valid.body.week)));
router.put('/plans/:date', validate({ params: dateParams, body: planBody }), async (req, res) => res.json(await wardrobe.plan(req.user, req.valid.params.date, req.valid.body)));
router.put('/plans/:date/worn', validate({ params: dateParams, body: wornBody }), async (req, res) => res.json(await wardrobe.setWorn(req.user, req.valid.params.date, req.valid.body.worn, todayKey(req.user.timezone))));
router.delete('/plans/:date', validate({ params: dateParams }), async (req, res) => { await wardrobe.unplan(req.user, req.valid.params.date); res.status(204).end(); });
