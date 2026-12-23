import { defineModel, ObjectId } from '../../shared/model.js';

export const CATEGORIES = ['shirt', 'tshirt', 'trousers', 'jeans', 'shoes', 'watch', 'accessory', 'other'];
export const OCCASIONS = ['everyday', 'work', 'interview', 'occasion'];
export const Item = defineModel('WardrobeItem', 'wardrobeItems', {
  name: { type: String, required: true }, category: { type: String, enum: CATEGORIES, required: true }, color: { type: String, default: '' }, type: { type: String, default: '' }, brand: { type: String, default: '' },
  photoId: { type: ObjectId, default: null }, notes: { type: String, default: '' }, available: { type: Boolean, default: true }, // false while in the wash or being repaired
});
export const Outfit = defineModel('Outfit', 'outfits', { name: { type: String, required: true }, itemIds: { type: [ObjectId], default: [] }, occasion: { type: String, enum: OCCASIONS, default: 'everyday' }, photoId: { type: ObjectId, default: null }, notes: { type: String, default: '' } });
export const Plan = defineModel('OutfitPlan', 'outfitPlans', { date: { type: String, required: true }, outfitId: { type: ObjectId, ref: 'Outfit', required: true }, outfitName: String, worn: { type: Boolean, default: false }, notes: { type: String, default: '' } }, (s) => s.index({ userId: 1, date: 1 }, { unique: true }));
