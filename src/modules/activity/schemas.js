import { z } from 'zod';
import { text } from '../../shared/validation.js';

export const listQuery = z.object({ module: text(30).optional(), recordId: text(40).optional(), limit: z.coerce.number().int().min(1).max(200).optional() });
