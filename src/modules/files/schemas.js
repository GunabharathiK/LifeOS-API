import { z } from 'zod';
import { KIND_NAMES } from '../../shared/file-kinds.js';
import { dateKey, idParams, objectId, optionalId, requiredText, text } from '../../shared/validation.js';
import { CATEGORIES } from './model.js';

const driveId = z.string().regex(/^[\w-]{4,200}$/, 'Invalid file id');
const flag = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');
export const listQuery = z.object({
  source: z.enum(['all', 'lifeos', 'google_drive']).default('all'), view: z.enum(['all', 'recent', 'starred', 'shared', 'trash']).default('all'), kind: z.enum(KIND_NAMES).optional(), q: text(100).optional().transform((v) => v || undefined),
  folderId: z.string().optional(), from: dateKey.optional(), to: dateKey.optional(), tag: text(40).optional(), category: z.enum(CATEGORIES).optional(), foldersOnly: flag,
  sort: z.enum(['name', 'modified', 'created', 'size', 'type', 'opened']).default('modified'), dir: z.enum(['asc', 'desc']).default('desc'), cursor: z.string().max(5000).optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
}).superRefine((v, ctx) => {
  const id = v.source === 'google_drive' ? driveId : z.union([z.literal('root'), objectId]);
  if (v.folderId && (v.source === 'all' || !id.safeParse(v.folderId).success)) ctx.addIssue({ code: 'custom', path: ['folderId'], message: 'Choose a folder in one place' });
});
export const itemParams = z.object({ source: z.enum(['lifeos', 'google_drive']), id: z.string() }).refine((v) => (v.source === 'lifeos' ? objectId : driveId).safeParse(v.id).success, { message: 'Invalid file id', path: ['id'] });
const name = requiredText('Name', 150).refine((v) => !/[\p{Cc}\\/:*?"<>|]/u.test(v), "A name can't contain \\ / : * ? \" < > |");
const some = (schema) => schema.refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update');
export const itemPatch = {
  lifeos: some(z.strictObject({ name: name.optional(), starred: z.boolean().optional(), folderId: optionalId, tags: z.array(requiredText('Tag', 40)).max(20).transform((t) => [...new Set(t.map((x) => x.toLowerCase()))]).optional(), description: text(2000).optional(), category: z.enum(CATEGORIES).nullable().optional() })),
  google_drive: some(z.strictObject({ name: requiredText('Name', 250).optional(), starred: z.boolean().optional(), folderId: driveId.optional() })),
};
export const contentQuery = z.object({ download: flag, as: z.enum(['pdf', 'office']).optional() });
export const folderBody = z.object({ name: name.max(80, 'This is too long'), parentId: optionalId });
export const folderPatch = z.object({ name: name.max(80, 'This is too long'), parentId: optionalId, isStarred: z.boolean() });
export const uploadBody = z.object({ name: requiredText('File name', 500), size: z.number().int().min(1, 'This file is empty'), folderId: optionalId });
export const uploadQuery = z.object({ allowDuplicate: flag });
export const importBody = z.object({ id: driveId, folderId: optionalId, allowDuplicate: z.boolean().default(false) });
export const referenceBody = z.object({ id: driveId });
export { idParams };
