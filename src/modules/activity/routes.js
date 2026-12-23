import { Router } from 'express';
import { validate } from '../../shared/validation.js';
import { listQuery } from './schemas.js';
import * as service from './service.js';

export const router = Router();
router.get('/', validate({ query: listQuery }), async (req, res) => res.json(await service.list(req.user.id, req.valid.query)));
