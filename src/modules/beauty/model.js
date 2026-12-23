import { defineModel, ObjectId } from '../../shared/model.js';

export const BeautyProduct = defineModel('BeautyProduct', 'beautyProducts', {
  name: { type: String, required: true }, brand: { type: String, default: '' }, category: { type: String, default: 'Skincare' },
  purchaseDate: { type: String, default: null }, expiryDate: { type: String, default: null }, usage: { type: String, default: '' },
  price: { type: Number, default: null }, notes: { type: String, default: '' }, photoId: { type: ObjectId, default: null }, finished: { type: Boolean, default: false },
}, (s) => s.index({ userId: 1, expiryDate: 1 }));
