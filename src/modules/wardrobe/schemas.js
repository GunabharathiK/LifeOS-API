import { z } from 'zod';
import { dateKey, objectId, optionalId, requiredText, text } from '../../shared/validation.js';
import { CATEGORIES, OCCASIONS } from './model.js';

export const itemSchema = z.object({ name: requiredText('Name', 100), category: z.enum(CATEGORIES), color: text(50).optional(), type: text(50).optional(), brand: text(50).optional(), photoId: optionalId, notes: text(2000).optional(), available: z.boolean().optional() });
export const outfitSchema = z.object({ name: requiredText('Name', 100), itemIds: z.array(objectId).max(20).optional(), occasion: z.enum(OCCASIONS).optional(), photoId: optionalId, notes: text(2000).optional() });
export const dateParams = z.object({ date: dateKey });
export const planBody = z.object({ outfitId: objectId, notes: text(1000).optional(), allowRepeat: z.boolean().optional() });
export const wornBody = z.object({ worn: z.boolean() });
export const weekBody = z.object({ week: dateKey });
