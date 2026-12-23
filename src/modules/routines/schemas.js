import { z } from 'zod';
import { dateKey, requiredText, text, timeKey } from '../../shared/validation.js';
import { MAX_EXTRA_TIMES } from './model.js';
import { recurrenceSchema, remindersSchema } from '../tasks/index.js';

const module = z.enum(['beauty', 'night']);
export const routineSchema = z.object({
  module, name: requiredText('Name', 100), category: text(50).optional(), date: dateKey, startTime: timeKey.nullable().optional(), extraTimes: z.array(timeKey).max(MAX_EXTRA_TIMES).optional(), recurrence: recurrenceSchema, reminders: remindersSchema.optional(),
  steps: z.array(z.object({ id: text(40).optional(), title: requiredText('Step'), link: z.union([z.literal(''), z.string().regex(/^\/[a-z][\w\-/?=]*$/)]).optional() })).max(40).optional(), notes: text(2000).optional(), active: z.boolean().optional(),
});
export const startersBody = z.object({ module });
export const listQuery = z.object({ module: module.optional() });
