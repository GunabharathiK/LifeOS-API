import { defineModel, ObjectId } from '../../shared/model.js';

export const Category = defineModel('Category', 'categories', {
  kind: { type: String, enum: ['task', 'income', 'expense'], required: true },
  key: { type: String, default: null }, // stable name for built-in categories, used by other modules
  name: { type: String, required: true },
  parentId: { type: ObjectId, default: null },
}, (s) => s.index({ userId: 1, kind: 1, parentId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } }));
