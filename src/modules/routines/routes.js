import { Router } from 'express';
import { crudRouter } from '../../shared/crud.js';
import { validate } from '../../shared/validation.js';
import { listQuery, routineSchema, startersBody } from './schemas.js';
import { addStarters, routines } from './service.js';

export const router = Router();
router.post('/starters', validate({ body: startersBody }), async (req, res) => res.status(201).json(await addStarters(req.user, req.valid.body.module)));
crudRouter(routines, routineSchema, { router, query: listQuery });
