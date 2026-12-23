import { defineModel, ObjectId } from '../../shared/model.js';

export const MEALS = ['breakfast', 'lunch', 'snacks', 'dinner'];
export const Recipe = defineModel('Recipe', 'recipes', {
  name: { type: String, required: true }, ingredients: { type: [{ _id: false, name: String, quantity: { type: Number, default: null }, unit: { type: String, default: '' } }], default: [] },
  servings: { type: Number, default: 2 }, steps: { type: [String], default: [] }, cookMinutes: { type: Number, default: null }, meal: { type: String, default: null }, photoId: { type: ObjectId, default: null }, notes: { type: String, default: '' },
});
export const MealPlan = defineModel('MealPlan', 'mealPlans', {
  date: { type: String, required: true }, meal: { type: String, enum: MEALS, required: true }, recipeId: { type: ObjectId, ref: 'Recipe', default: null }, title: { type: String, required: true },
  servings: { type: Number, default: 2 }, cookAt: { type: String, default: null }, prep: { type: [{ _id: false, id: String, title: String }], default: [] }, notes: { type: String, default: '' },
}, (s) => s.index({ userId: 1, date: 1 }));
export const PantryItem = defineModel('PantryItem', 'pantryItems', { name: { type: String, required: true }, note: { type: String, default: '' } }, (s) => s.index({ userId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } }));
