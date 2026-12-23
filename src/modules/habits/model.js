import { defineModel, ObjectId } from '../../shared/model.js';

export const Habit = defineModel('Habit', 'habits', {
  name: { type: String, required: true }, frequency: { type: String, enum: ['daily', 'weekly'], default: 'daily' }, weekdays: { type: [Number], default: [] },
  target: { type: Number, default: 1 }, // times per day (daily) or days per week (weekly)
  startDate: { type: String, required: true }, reminderTime: { type: String, default: null }, notes: { type: String, default: '' }, archived: { type: Boolean, default: false },
});
export const HabitLog = defineModel('HabitLog', 'habitLogs', {
  habitId: { type: ObjectId, ref: 'Habit', required: true }, date: { type: String, required: true }, count: { type: Number, default: 0 }, status: { type: String, enum: ['done', 'skipped'], default: 'done' },
}, (s) => { s.index({ habitId: 1, date: 1 }, { unique: true }); s.index({ userId: 1, date: 1 }); });
