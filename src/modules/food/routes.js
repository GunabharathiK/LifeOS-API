import { Router } from 'express';
import { crudRouter } from '../../shared/crud.js';
import { rangeQuery, validate } from '../../shared/validation.js';
import { mealSchema, pantrySchema, recipeSchema, weekBody } from './schemas.js';
import * as food from './service.js';

export const router = Router();
router.use('/recipes', crudRouter(food.recipes, recipeSchema));
router.use('/pantry', crudRouter(food.pantry, pantrySchema));
router.get('/week', validate({ query: rangeQuery(31) }), async (req, res) => res.json(await food.mealsBetween(req.user.id, req.valid.query.from, req.valid.query.to)));
router.post('/meals/repeat', validate({ body: weekBody }), async (req, res) => res.status(201).json(await food.repeatPreviousWeek(req.user.id, req.valid.body.week)));
router.use('/meals', crudRouter(food.meals, mealSchema));
router.get('/grocery', validate({ query: rangeQuery(31) }), async (req, res) => res.json(await food.groceryList(req.user.id, req.valid.query.from, req.valid.query.to)));
