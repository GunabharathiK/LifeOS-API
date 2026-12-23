import { z } from 'zod';
import { dateKey, money, objectId, positiveMoney, requiredText, text, webUrl } from '../../shared/validation.js';
import { PAYMENT_METHODS } from '../finance/index.js';
import { LISTS } from './model.js';

const list = z.enum(LISTS);
export const itemSchema = z.object({ name: requiredText('Item', 150), list: list.optional(), quantity: z.number().min(0).max(1e6).nullable().optional(), unit: text(20).optional(), url: webUrl.optional(), notes: text(2000).optional(), estimatedPrice: money.nullable().optional() });
export const listQuery = z.object({ q: text(100).optional(), list: list.optional(), status: z.enum(['needed', 'purchased']).optional() });
export const purchaseBody = z.object({
  actualPrice: positiveMoney.nullable().optional(), purchaseDate: dateKey.optional(),
  expense: z.object({ accountId: objectId, categoryId: objectId, paymentMethod: z.enum(PAYMENT_METHODS).nullable().optional(), allowDuplicate: z.boolean().optional() }).nullable().optional(),
});
export const undoBody = z.object({ removeExpense: z.boolean().default(false) });
