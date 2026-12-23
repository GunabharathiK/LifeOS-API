import { z } from 'zod';
import { dateKey, requiredText, text, timeKey } from '../../shared/validation.js';

export const habitSchema = z.object({
  name: requiredText('Habit', 100), frequency: z.enum(['daily', 'weekly']).optional(), weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(), target: z.number().int().min(1).max(50).optional(),
  startDate: dateKey, reminderTime: timeKey.nullable().optional(), notes: text(2000).optional(), archived: z.boolean().optional(),
});
export const logBody = z.object({ date: dateKey, count: z.number().int().min(0).max(50).default(0), skipped: z.boolean().default(false) });
