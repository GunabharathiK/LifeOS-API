import { defineModel, ObjectId } from '../../shared/model.js';

export const LISTS = ['grocery', 'skincare', 'clothing', 'household', 'wishlist'];
export const ShoppingItem = defineModel('ShoppingItem', 'shoppingItems', {
  name: { type: String, required: true }, list: { type: String, enum: LISTS, default: 'grocery' },
  quantity: { type: Number, default: null }, unit: { type: String, default: '' }, url: { type: String, default: '' }, notes: { type: String, default: '' },
  estimatedPrice: { type: Number, default: null }, actualPrice: { type: Number, default: null },
  status: { type: String, enum: ['needed', 'purchased'], default: 'needed' }, purchaseDate: { type: String, default: null },
  transactionId: { type: ObjectId, default: null }, // set only when the person records the purchase as an expense
}, (s) => s.index({ userId: 1, status: 1, list: 1 }));
