import { defineModel, ObjectId } from '../../shared/model.js';

const recurrence = {
  freq: { type: String, enum: ['none', 'daily', 'weekly', 'monthly', 'dates'], default: 'none' },
  interval: { type: Number, default: 1 },
  weekdays: { type: [Number], default: [] },
  dates: { type: [String], default: [] },
  until: { type: String, default: null },
};
export const Task = defineModel('Task', 'tasks', {
  title: { type: String, required: true },
  description: { type: String, default: '' },
  kind: { type: String, enum: ['task', 'event'], default: 'task' },
  category: { type: String, default: 'Personal' },
  date: { type: String, required: true },
  startTime: { type: String, default: null },
  endTime: { type: String, default: null },
  priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
  recurrence,
  reminders: { type: [Number], default: [] },
  checklist: { type: [{ _id: false, id: String, title: String, link: String }], default: [] },
  notes: { type: String, default: '' },
  source: { type: { _id: false, module: String, recordId: String, key: String }, default: undefined },
  seriesId: { type: ObjectId, default: null }, // shared by the parts of a series split by a "this and future" edit
  deleted: { type: Boolean, default: false },
}, (s) => {
  s.index({ userId: 1, date: 1 });
  s.index({ userId: 1, 'source.module': 1, 'source.recordId': 1, 'source.key': 1 },
    { unique: true, partialFilterExpression: { 'source.recordId': { $exists: true }, deleted: false } });
});

export const Occurrence = defineModel('TaskOccurrence', 'taskOccurrences', {
  taskId: { type: ObjectId, ref: 'Task', required: true },
  date: { type: String, required: true }, // the date the series produced, even if moved
  movedTo: { type: String, default: null },
  status: { type: String, enum: ['pending', 'completed', 'skipped', 'cancelled'], default: 'pending' },
  completedAt: { type: Date, default: null },
  checked: { type: [String], default: [] },
  overrides: { type: Object, default: {} },
  snapshot: { type: Object, default: null }, // what the task looked like when it was completed or skipped
}, (s) => {
  s.index({ taskId: 1, date: 1 }, { unique: true });
  s.index({ userId: 1, date: 1 });
  s.index({ userId: 1, movedTo: 1 });
});
