import { z } from 'zod';
import { dateKey, money, optionalId, requiredText, text } from '../../shared/validation.js';

const date = dateKey.nullable().optional();
export const productSchema = z.object({
  name: requiredText('Product name'), brand: text(100).optional(), category: text(50).optional(), purchaseDate: date, expiryDate: date, usage: text(2000).optional(), price: money.nullable().optional(), notes: text(5000).optional(), photoId: optionalId, finished: z.boolean().optional(),
});
