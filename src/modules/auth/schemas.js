import { z } from 'zod';
import { requiredText, timeKey, timezone } from '../../shared/validation.js';

// Accepts 98765 43210, 098765-43210 and +91 98765 43210, and always stores 9876543210.
const phone = z.string().max(30, 'Enter a valid 10-digit mobile number')
  .transform((v) => v.replace(/[\s()-]/g, '').replace(/^(?:\+?91|0)(?=\d{10}$)/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number'));
// bcrypt only reads the first 72 bytes, so longer passwords are refused rather than silently cut.
const password = z.string().min(10, 'Use at least 10 characters')
  .refine((v) => Buffer.byteLength(v) <= 72, 'Use at most 72 characters');

export const registerSchema = z.object({ name: requiredText('Name', 80), phone, password });
export const loginSchema = z.object({ phone, password: z.string().min(1, 'Enter your password').max(200) });
export const passwordSchema = z.object({ currentPassword: z.string().min(1, 'Enter your current password').max(200), newPassword: password });
const base64url = z.string().min(1).max(20_000).regex(/^[\w-]+$/);
const credential = (response) => z.object({ id: base64url, rawId: base64url, type: z.literal('public-key'), clientExtensionResults: z.record(z.string(), z.any()).default({}), authenticatorAttachment: z.string().max(30).nullish(), response });
export const passkeyStartSchema = z.object({ password: z.string().min(1, 'Enter your password').max(200) });
export const passkeyAddSchema = z.object({ name: requiredText('Device name', 60), response: credential(z.object({ clientDataJSON: base64url, attestationObject: base64url, transports: z.array(z.string().max(30)).max(10).optional() })) });
export const passkeyLoginSchema = z.object({ response: credential(z.object({ clientDataJSON: base64url, authenticatorData: base64url, signature: base64url, userHandle: base64url.nullish() })) });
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
