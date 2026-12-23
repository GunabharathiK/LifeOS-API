import { z } from 'zod';
import { idParams, objectId, text } from '../../shared/validation.js';
import { TYPES } from './types.js';

const type = z.enum(Object.keys(TYPES));
export const listQuery = z.object({ status: z.enum(['uploaded', 'processing', 'review', 'organized', 'failed', 'rejected']).optional(), q: text(100).optional() });
export const uploadBody = z.object({ hint: type.optional() });
export const saveBody = z.object({ type, values: z.record(z.string().max(50), z.any()).default({}), allowDuplicate: z.boolean().default(false) });
export const retryBody = z.object({ ai: z.boolean().optional() });
export const fromFileBody = z.object({ fileId: objectId });
export const asTypeParams = idParams.extend({ type });
