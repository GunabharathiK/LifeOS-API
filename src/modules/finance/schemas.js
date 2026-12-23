import { z } from 'zod';
import { attachments, dateKey, monthKey, objectId, optionalId, positiveMoney, money, requiredText, text } from '../../shared/validation.js';
import { recurrenceSchema, remindersSchema } from '../tasks/index.js';
import { ACCOUNT_TYPES, PAYMENT_METHODS } from './model.js';

const luhn = (digits) => [...digits].reverse().reduce((sum, d, i) => { const n = Number(d) * (i % 2 ? 2 : 1); return sum + (n > 9 ? n - 9 : n); }, 0) % 10 === 0;
/** Refuses text that looks like a full card number, PIN, CVV or password. */
export function looksSecret(value) {
  if (/\b(cvv2?|cvc|upi\s*pin|m-?pin|atm\s*pin|pin|passwords?|passcode)\b\s*(is|no\.?|number|:|=|-)?\s*\S*\d{3,}/i.test(value)) return true;
  return (value.match(/\d(?:[ -]?\d){12,18}/g) ?? []).some((m) => luhn(m.replace(/\D/g, '')));
}
const safe = (schema) => schema.refine((v) => !looksSecret(v), "Don't store card numbers, PINs, CVVs or passwords here");
const signed = z.number().int('Amount has too many decimals').min(-1e13).max(1e13);

export const accountSchema = z.object({ name: safe(requiredText('Account name', 60)), type: z.enum(ACCOUNT_TYPES), institution: safe(text(80)).optional(), openingBalance: signed.optional(), status: z.enum(['active', 'closed']).optional(), notes: safe(text(1000)).optional() });
export const transactionSchema = z.object({
  type: z.enum(['income', 'expense', 'transfer']), title: safe(requiredText('Title', 150)), amount: positiveMoney, date: dateKey, accountId: objectId, toAccountId: optionalId, categoryId: optionalId,
  paymentMethod: z.enum(PAYMENT_METHODS).nullable().optional(), merchant: safe(text(100)).optional(), reference: text(100).optional(), notes: safe(text(3000)).optional(), attachments: attachments.optional(),
});
export const createTransactionSchema = transactionSchema.extend({ idempotencyKey: z.string().min(8).max(80).optional(), allowDuplicate: z.boolean().optional() });
export const transactionQuery = z.object({
  from: dateKey.optional(), to: dateKey.optional(), type: z.enum(['income', 'expense', 'transfer']).optional(), accountId: objectId.optional(), categoryId: objectId.optional(), q: text(100).optional(),
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const budgetSchema = z.object({ overall: positiveMoney.nullable(), limits: z.array(z.object({ categoryId: objectId, amount: positiveMoney })).max(100) })
  .refine((b) => new Set(b.limits.map((l) => l.categoryId)).size === b.limits.length, { message: 'Each category can have one limit', path: ['limits'] });
export const monthParams = z.object({ month: monthKey });
export const goalSchema = z.object({ name: requiredText('Goal name', 100), targetAmount: positiveMoney, targetDate: dateKey.nullable().optional(), notes: text(2000).optional() });
export const contributionSchema = z.object({ id: z.string().min(8).max(80), kind: z.enum(['add', 'withdraw']).default('add'), amount: positiveMoney, date: dateKey, note: text(200).default('') });
export const recurringSchema = z.object({
  type: z.enum(['income', 'expense']), title: safe(requiredText('Title', 150)), amount: positiveMoney, accountId: objectId, categoryId: objectId, paymentMethod: z.enum(PAYMENT_METHODS).nullable().optional(), merchant: safe(text(100)).optional(), notes: safe(text(2000)).optional(),
  date: dateKey, recurrence: recurrenceSchema, reminders: remindersSchema.optional(), autoPost: z.boolean().optional(), active: z.boolean().optional(),
});
export const postSchema = z.object({ date: dateKey, amount: money.min(1).optional() });
