import { z } from 'zod';
import { dateKey, optionalId, requiredText, text, timeKey } from '../../shared/validation.js';
import { MEALS } from './model.js';

const servings = z.number().int().min(1, 'At least 1 person').max(100);
const meal = z.enum(MEALS);
export const recipeSchema = z.object({
  name: requiredText('Recipe name'), servings: servings.optional(), cookMinutes: z.number().int().min(0).max(2880).nullable().optional(), meal: meal.nullable().optional(), photoId: optionalId, notes: text(5000).optional(),
  ingredients: z.array(z.object({ name: requiredText('Ingredient', 100), quantity: z.number().min(0).max(1e6).nullable().default(null), unit: text(20).default('') })).max(100).optional(), steps: z.array(requiredText('Step', 2000)).max(100).optional(),
});
export const mealSchema = z.object({ date: dateKey, meal, recipeId: optionalId, title: text().optional(), servings: servings.optional(), cookAt: timeKey.nullable().optional(), prep: z.array(z.object({ id: text(40).optional(), title: requiredText('Step') })).max(30).optional(), notes: text(2000).optional() });
export const pantrySchema = z.object({ name: requiredText('Ingredient', 100), note: text(100).optional() });
export const weekBody = z.object({ week: dateKey });
