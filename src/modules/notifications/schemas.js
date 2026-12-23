import { z } from 'zod';
import { dateKey, objectId } from '../../shared/validation.js';

const minutes = z.number().int().min(1).max(7 * 1440).default(10);
export const snoozeBody = z.object({ taskId: objectId, date: dateKey, minutes });
export const actionBody = z.object({ action: z.enum(['read', 'dismiss', 'complete', 'snooze']), minutes });
export const subscribeBody = z.object({ endpoint: z.string().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) });
export const unsubscribeBody = z.object({ endpoint: z.string().max(1000) });
