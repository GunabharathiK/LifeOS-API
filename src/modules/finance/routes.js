import { Router } from 'express';
import { z } from 'zod';
import { crudRouter } from '../../shared/crud.js';
import { idParams, monthKey, parsePatch, rangeQuery, validate } from '../../shared/validation.js';
import * as finance from './service.js';
import * as s from './schemas.js';

export const router = Router();
const byId = validate({ params: idParams });
router.get('/overview', validate({ query: z.object({ month: monthKey.optional() }) }), async (req, res) => res.json(await finance.overview(req.user, req.valid.query.month)));

router.post('/accounts/:id/rebuild', byId, async (req, res) => res.json(await finance.rebuildBalance(req.user.id, req.valid.params.id)));
router.use('/accounts', crudRouter(finance.accounts, s.accountSchema));

router.get('/transactions', validate({ query: s.transactionQuery }), async (req, res) => res.json(await finance.listTransactions(req.user.id, req.valid.query)));
router.post('/transactions', validate({ body: s.createTransactionSchema }), async (req, res) => { const { transaction, created } = await finance.createTransaction(req.user, req.valid.body); res.status(created ? 201 : 200).json(transaction); });
router.get('/transactions/:id', byId, async (req, res) => res.json(await finance.getTransaction(req.user.id, req.valid.params.id)));
router.patch('/transactions/:id', byId, async (req, res) => res.json(await finance.updateTransaction(req.user, req.valid.params.id, parsePatch(s.transactionSchema, req.body))));
router.delete('/transactions/:id', byId, async (req, res) => { await finance.deleteTransaction(req.user, req.valid.params.id); res.status(204).end(); });

router.get('/reports', validate({ query: rangeQuery(1100) }), async (req, res) => res.json(await finance.report(req.user, req.valid.query.from, req.valid.query.to)));
const month = validate({ params: s.monthParams });
router.get('/budgets/:month', month, async (req, res) => res.json(await finance.budgetFor(req.user.id, req.valid.params.month)));
router.put('/budgets/:month', validate({ params: s.monthParams, body: s.budgetSchema }), async (req, res) => res.json(await finance.saveBudget(req.user, req.valid.params.month, req.valid.body)));
router.post('/budgets/:month/copy', month, async (req, res) => res.status(201).json(await finance.copyBudget(req.user, req.valid.params.month)));

router.post('/recurring/:id/post', validate({ params: idParams, body: s.postSchema }), async (req, res) => res.status(201).json(await finance.postRecurring(req.user, req.valid.params.id, req.valid.body)));
router.use('/recurring', crudRouter(finance.recurring, s.recurringSchema));
router.post('/goals/:id/contributions', validate({ params: idParams, body: s.contributionSchema }), async (req, res) => res.status(201).json(await finance.contribute(req.user.id, req.valid.params.id, req.valid.body)));
router.use('/goals', crudRouter(finance.goals, s.goalSchema));
