import { z } from 'zod';
import { optionalId, requiredText } from '../../shared/validation.js';

const kind = z.enum(['task', 'income', 'expense']);
export const categorySchema = z.object({ kind, name: requiredText('Name', 50), parentId: optionalId });
export const listQuery = z.object({ kind: kind.optional() });
