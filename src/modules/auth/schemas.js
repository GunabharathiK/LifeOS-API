import { z } from 'zod';
import { requiredText, timeKey, timezone } from '../../shared/validation.js';

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'));
// bcrypt only reads the first 72 bytes, so longer passwords are refused rather than silently cut.
const password = z.string().min(10, 'Use at least 10 characters')
  .refine((v) => Buffer.byteLength(v) <= 72, 'Use at most 72 characters');

export const registerSchema = z.object({ name: requiredText('Name', 80), email, password });
export const loginSchema = z.object({ email, password: z.string().min(1, 'Enter your password').max(200) });
export const passwordSchema = z.object({ currentPassword: z.string().min(1, 'Enter your current password').max(200), newPassword: password });
export const profileSchema = z.object({
  name: requiredText('Name', 80).optional(),
  timezone: timezone.optional(),
  preferences: z.object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    defaultReminderTime: timeKey,
    budgetWarnPercent: z.number().int().min(10).max(100),
    outfitRepeatDays: z.number().int().min(0).max(60),
    notifications: z.object({
      inApp: z.boolean(), push: z.boolean(),
      quietFrom: timeKey.nullable(), quietTo: timeKey.nullable(),
      mutedModules: z.array(z.string().max(30)).max(20),
    }).partial(),
  }).partial().optional(),
});
