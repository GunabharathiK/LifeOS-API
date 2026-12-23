import { Router } from 'express';
import { crudRouter } from '../../shared/crud.js';
import { idParams, validate } from '../../shared/validation.js';
import { applicationQuery, applicationSchema, assessmentSchema, byApplication, interviewSchema } from './schemas.js';
import * as career from './service.js';

export const router = Router();
router.get('/applications/:id/detail', validate({ params: idParams }), async (req, res) => res.json(await career.applicationDetail(req.user.id, req.valid.params.id)));
router.use('/applications', crudRouter(career.applications, applicationSchema, { query: applicationQuery }));
router.use('/interviews', crudRouter(career.interviews, interviewSchema, { query: byApplication }));
router.use('/assessments', crudRouter(career.assessments, assessmentSchema, { query: byApplication }));
