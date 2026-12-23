import { z } from 'zod';
import { dateKey, requiredText, text, timeKey, objectId } from '../../shared/validation.js';

export const recurrenceSchema = z.object({
  freq: z.enum(['none', 'daily', 'weekly', 'monthly', 'dates']),
  interval: z.number().int().min(1).max(365).default(1),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  dates: z.array(dateKey).max(100).default([]),
  until: dateKey.nullable().default(null),
}).refine((r) => r.freq !== 'dates' || r.dates.length > 0, { message: 'Add at least one date', path: ['dates'] });

/** Minutes before the start time; 0 means at the start. */
export const remindersSchema = z.array(z.number().int().min(0).max(7 * 1440)).max(5);

export const taskSchema = z.object({
  title: requiredText('Title', 200),
  description: text(5000).optional(),
  kind: z.enum(['task', 'event']).optional(),
  category: text(50).optional(),
  date: dateKey,
  startTime: timeKey.nullable().optional(),
  endTime: timeKey.nullable().optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  recurrence: recurrenceSchema.optional(),
  reminders: remindersSchema.optional(),
  checklist: z.array(z.object({ id: text(40).optional(), title: requiredText('Item', 200), link: text(200).optional() })).max(50).optional(),
  notes: text(5000).optional(),
});
export const scopeQuery = z.object({ scope: z.enum(['this', 'future', 'all']).default('all'), date: dateKey.optional() });
export const listQuery = z.object({
  from: dateKey, to: dateKey,
  category: text(50).optional(), module: text(30).optional(), status: z.enum(['pending', 'completed', 'skipped']).optional(), q: text(100).optional(),
}).refine((v) => v.to >= v.from, { message: 'End date must be after start date', path: ['to'] });
export const statusBody = z.object({ date: dateKey, status: z.enum(['pending', 'completed', 'skipped']) });
export const checkBody = z.object({ date: dateKey, itemId: text(40), done: z.boolean() });
export const occurrenceParams = z.object({ id: objectId });
