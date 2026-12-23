import { withTransaction } from '../../config/db.js';
import { badRequest, conflict, isDuplicateKey, notFound } from '../../shared/errors.js';
import * as activity from '../activity/index.js';
import { FileFolder, UploadedDocument } from './model.js';

const MAX_DEPTH = 8;
export const SUGGESTED = ['Personal Documents', 'Education & Certificates', 'Career & Job Documents', 'Identity Documents', 'Financial Documents', 'Medical & Health Documents', 'Photos & Memories', 'Work Documents', 'Important Records', 'Other Documents'];
const taken = (err) => (isDuplicateKey(err) ? conflict('FOLDER_EXISTS', 'There is already a folder with this name here') : err);
const log = (userId, action, folder, summary) => activity.record(userId, { module: 'files', action, recordId: folder.id, summary });

export async function get(userId, id) {
  const f = await FileFolder.findOne({ _id: id, userId });
  if (!f) throw notFound('Folder');
  return f;
}
/** Every folder with the number of files directly inside. One person's folders are few enough to send together. */
export async function list(userId) {
  const [folders, counts] = await Promise.all([
    FileFolder.find({ userId }).collation({ locale: 'en', strength: 2, numericOrdering: true }).sort({ name: 1 }),
    UploadedDocument.aggregate([{ $match: { userId: new FileFolder.base.Types.ObjectId(String(userId)), trashedAt: null, folderId: { $ne: null } } }, { $group: { _id: '$folderId', n: { $sum: 1 } } }]),
  ]);
  const n = new Map(counts.map((c) => [String(c._id), c.n]));
  return folders.map((f) => ({ ...f.toJSON(), files: n.get(f.id) ?? 0 }));
}
/** The folder and everything below it, as ids. */
export async function within(userId, id) {
  const all = await FileFolder.find({ userId }).select('parentId');
  const out = [String(id)];
  for (let i = 0; i < out.length; i += 1) out.push(...all.filter((f) => String(f.parentId) === out[i] && !out.includes(f.id)).map((f) => f.id));
  return out;
}
async function assertPlace(userId, parentId, folder) {
  if (!parentId) return;
  const byId = new Map((await FileFolder.find({ userId })).map((f) => [f.id, f]));
  if (!byId.has(String(parentId))) throw notFound('Folder');
  let depth = 1;
  for (let at = byId.get(String(parentId)); at; at = byId.get(String(at.parentId))) {
    if (folder && at.id === folder.id) throw badRequest("A folder can't be moved into itself");
    depth += 1;
    if (depth > MAX_DEPTH) throw badRequest(`Folders can be nested ${MAX_DEPTH} deep at most`);
  }
}
export async function create(userId, { name, parentId = null }) {
  await assertPlace(userId, parentId);
  let folder;
  try { folder = await FileFolder.create({ userId, name, parentId }); } catch (err) { throw taken(err); }
  await log(userId, 'folder.created', folder, `Created the folder “${name}”`);
  return folder;
}
/** Adds the suggested folders that don't exist yet, so pressing it twice changes nothing. */
export async function addSuggested(userId) {
  for (const name of SUGGESTED) {
    try { await FileFolder.create({ userId, name, parentId: null }); } catch (err) { if (!isDuplicateKey(err)) throw err; }
  }
  return list(userId);
}
export async function update(userId, id, patch) {
  const folder = await get(userId, id);
  if (patch.parentId !== undefined) await assertPlace(userId, patch.parentId, folder);
  const before = folder.name;
  folder.set(patch);
  try { await folder.save(); } catch (err) { throw taken(err); }
  if (before !== folder.name) await log(userId, 'folder.renamed', folder, `Renamed the folder “${before}” to “${folder.name}”`);
  return folder;
}
/** Deletes the folder and those inside it. Their files go to the trash, where they can be restored. */
export async function remove(userId, id) {
  const folder = await get(userId, id);
  const ids = await within(userId, id);
  const files = { userId, folderId: { $in: ids } };
  if (await UploadedDocument.exists({ ...files, status: { $in: ['uploaded', 'processing'] } })) throw conflict('BUSY', 'Smart Upload is reading a file in this folder. Try again in a moment.');
  const moved = await withTransaction(async (session) => {
    const r = await UploadedDocument.updateMany({ ...files, trashedAt: null }, { trashedAt: new Date() }, { session, timestamps: false });
    await FileFolder.deleteMany({ userId, _id: { $in: ids } }, { session });
    return r.modifiedCount;
  });
  await log(userId, 'folder.deleted', folder, `Deleted the folder “${folder.name}”${moved ? ` and moved ${moved} ${moved === 1 ? 'file' : 'files'} to the trash` : ''}`);
  return { trashed: moved };
}
