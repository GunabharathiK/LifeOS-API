import { Router } from 'express';
import { validate } from '../../shared/validation.js';
import { exportCsv } from './exports.js';
import { exportParams, exportQuery, summaryQuery } from './schemas.js';
import { summary } from './service.js';

export const router = Router();
router.get('/', validate({ query: summaryQuery }), async (req, res) => res.json(await summary(req.user, req.valid.query.from, req.valid.query.to)));
router.get('/export/:section', validate({ params: exportParams, query: exportQuery }), async (req, res) => {
  const { section } = req.valid.params; const { from, to } = req.valid.query;
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${section}-${from}-to-${to}.csv"` });
  res.send(await exportCsv(req.user, section, from, to));
});
