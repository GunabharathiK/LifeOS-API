import { z } from 'zod';
import { optionalId, requiredText, text } from '../../shared/validation.js';

const kind = z.enum(['note', 'question']);
export const noteSchema = z.object({ kind: kind.optional(), title: requiredText('Title', 500), body: text(20_000).optional(), topic: text(60).optional(), confidence: z.enum(['new', 'practising', 'confident']).optional(), relatedId: optionalId });
export const listQuery = z.object({ kind: kind.optional(), q: text(100).optional() });
