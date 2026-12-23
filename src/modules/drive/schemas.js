import { z } from 'zod';

export const driveId = z.string().regex(/^[\w-]{4,200}$/, 'Invalid Google Drive id');
export const startBody = z.object({ access: z.enum(['read', 'write']).default('read') });
export const finishBody = z.object({ code: z.string().min(1).max(2000), state: z.string().min(20).max(200) });
export const folderParams = z.object({ id: driveId });
