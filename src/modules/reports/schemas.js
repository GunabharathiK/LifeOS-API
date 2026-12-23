import { z } from 'zod';
import { rangeQuery } from '../../shared/validation.js';
import { SECTIONS } from './exports.js';

export const summaryQuery = rangeQuery(400);
export const exportQuery = rangeQuery(1100);
export const exportParams = z.object({ section: z.enum(SECTIONS) });
