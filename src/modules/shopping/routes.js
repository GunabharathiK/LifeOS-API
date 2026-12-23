import { Router } from 'express';
import { crudRouter } from '../../shared/crud.js';
import { idParams, rangeQuery, validate } from '../../shared/validation.js';
import { itemSchema, listQuery, purchaseBody, undoBody } from './schemas.js';
import * as shopping from './service.js';

export const router = Router();
router.get('/', validate({ query: listQuery }), async (req, res) => res.json(await shopping.list(req.user.id, req.valid.query)));
router.post('/from-meals', validate({ body: rangeQuery(31) }), async (req, res) => res.json(await shopping.addFromMeals(req.user, req.valid.body.from, req.valid.body.to)));
router.post('/:id/purchase', validate({ params: idParams, body: purchaseBody }), async (req, res) => res.json(await shopping.purchase(req.user, req.valid.params.id, req.valid.body)));
router.post('/:id/undo', validate({ params: idParams, body: undoBody }), async (req, res) => res.json(await shopping.undoPurchase(req.user, req.valid.params.id, req.valid.body)));
crudRouter(shopping.items, itemSchema, { router });
