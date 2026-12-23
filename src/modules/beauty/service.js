import { createCrudService } from '../../shared/crud.js';
import { addDays } from '../../shared/dates.js';
import * as files from '../files/index.js';
import { removeLinked, syncLinked } from '../tasks/index.js';
import { BeautyProduct } from './model.js';

export const products = createCrudService(BeautyProduct, {
  label: 'Product', sort: { finished: 1, name: 1 }, searchFields: ['name', 'brand'],
  async check(doc, { userId }) { if (doc.photoId && doc.isModified('photoId')) await files.assertOwned(userId, [doc.photoId]); },
  afterSave: (doc, { userId }) => syncLinked(userId, { module: 'beauty', recordId: doc.id, key: 'expiry' }, doc.expiryDate && !doc.finished
    ? { title: `${doc.name} expires`, kind: 'event', category: 'Personal', date: doc.expiryDate, reminders: [7 * 1440] } : null),
  afterDelete: (doc, { userId }) => removeLinked(userId, { module: 'beauty', recordId: doc.id }),
});
export const search = async (user, q) => (await products.list(user.id, { q }).limit(5)).map((p) => ({ title: p.name, subtitle: p.brand || p.category, link: `/beauty/products?open=${p.id}` }));
export const dashboard = async (user, { today }) => ({ expiring: await BeautyProduct.find({ userId: user.id, finished: false, expiryDate: { $ne: null, $lte: addDays(today, 30) } }).sort({ expiryDate: 1 }).limit(3) });
/** Records that refer to a stored file, for My Files. */
export const fileUses = async (userId, id) => (await BeautyProduct.find({ userId, photoId: id })).map((p) => ({ label: p.name, link: `/beauty/products?open=${p.id}` }));
