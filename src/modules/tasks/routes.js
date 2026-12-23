import { Router } from 'express';
import { idParams, parsePatch, validate } from '../../shared/validation.js';
import { checkBody, listQuery, scopeQuery, statusBody, taskSchema } from './schemas.js';
import * as tasks from './service.js';

export const router = Router();
router.get('/', validate({ query: listQuery }), async (req, res) => res.json(await tasks.listRange(req.user, req.valid.query)));
router.get('/overdue', async (req, res) => res.json(await tasks.listOverdue(req.user)));
router.post('/', validate({ body: taskSchema }), async (req, res) => res.status(201).json(await tasks.createTask(req.user, req.valid.body)));
router.patch('/:id', validate({ params: idParams, query: scopeQuery }), async (req, res) =>
  res.json(await tasks.updateTask(req.user, req.valid.params.id, parsePatch(taskSchema, req.body), req.valid.query)));
router.delete('/:id', validate({ params: idParams, query: scopeQuery }), async (req, res) => {
  await tasks.deleteTask(req.user, req.valid.params.id, req.valid.query);
  res.status(204).end();
});
router.put('/:id/status', validate({ params: idParams, body: statusBody }), async (req, res) =>
  res.json(await tasks.setStatus(req.user, req.valid.params.id, req.valid.body.date, req.valid.body.status)));
router.put('/:id/checklist', validate({ params: idParams, body: checkBody }), async (req, res) => {
  const { date, itemId, done } = req.valid.body;
  res.json(await tasks.setChecklistItem(req.user, req.valid.params.id, date, itemId, done));
});
