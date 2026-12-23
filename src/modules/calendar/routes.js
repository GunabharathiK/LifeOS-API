import { Router } from 'express';
import { rangeQuery, validate } from '../../shared/validation.js';
import { listRange } from '../tasks/index.js';

/** The calendar owns no data. It is a read-only view over the task engine, so nothing can appear twice. */
export const router = Router();
router.get('/', validate({ query: rangeQuery(100) }), async (req, res) => res.json(await listRange(req.user, req.valid.query)));
