import { Router } from 'express';
import { overview } from './service.js';

export const router = Router();
router.get('/', async (req, res) => res.json(await overview(req.user, req.app.locals.modules)));
