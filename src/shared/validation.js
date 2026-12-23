import { z } from 'zod';
import { badRequest } from './errors.js';
import { diffDays, isDateKey, isTimeKey, isTimezone } from './dates.js';

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
export const optionalId = objectId.nullable().optional();
export const dateKey = z.string().refine(isDateKey, 'Enter a valid date');
export const timeKey = z.string().refine(isTimeKey, 'Enter a valid time');
export const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Enter a valid month');
export const timezone = z.string().refine(isTimezone, 'Unknown timezone');
/** Money is always an integer number of minor units (paise). */
export const money = z.number().int('Amount has too many decimals').min(0).max(1e13);
export const positiveMoney = money.min(1, 'Amount must be more than zero');
export const text = (max = 200) => z.string().trim().max(max);
export const requiredText = (label, max = 200) => z.string().trim().min(1, `${label} is required`).max(max);
export const webUrl = z.union([z.literal(''), z.string().trim().max(2000).regex(/^https?:\/\/\S+$/i, 'Enter a link starting with http:// or https://')]);
export const attachments = z.array(objectId).max(20);
export const idParams = z.object({ id: objectId });
export const searchQuery = z.object({ q: text(100).optional() });

export const rangeQuery = (maxDays = 400) => z.object({ from: dateKey, to: dateKey }).refine((v) => v.to >= v.from, { message: 'End date must be after start date', path: ['to'] })
  .refine((v) => diffDays(v.to, v.from) <= maxDays, { message: `Choose a range of at most ${maxDays} days`, path: ['to'] });

/** Validates request parts and puts the parsed values on req.valid. */
export const validate = (parts) => (req, _res, next) => {
  req.valid = { ...req.valid };
  for (const [part, schema] of Object.entries(parts)) req.valid[part] = schema.parse(req[part] ?? {});
  next();
};

/** PATCH validation: only keys the client sent survive, so schema defaults never overwrite stored values. */
export const parsePatch = (schema, body) => {
  const parsed = schema.partial().parse(body ?? {});
  const out = Object.fromEntries(Object.entries(parsed).filter(([k]) => Object.hasOwn(body, k)));
  if (!Object.keys(out).length) throw badRequest('Nothing to update');
  return out;
};
export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const contains = (q) => new RegExp(escapeRegex(q), 'i');
