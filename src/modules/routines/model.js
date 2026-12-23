import { defineModel } from '../../shared/model.js';

export const MAX_EXTRA_TIMES = 5;
export const Routine = defineModel('Routine', 'routines', {
  module: { type: String, enum: ['beauty', 'night'], required: true },
  name: { type: String, required: true },
  category: { type: String, default: '' },
  date: { type: String, required: true }, // first day
  startTime: { type: String, default: null },
  extraTimes: { type: [String], default: [] }, // 2nd, 3rd... time of the same day
  extraSince: { type: [String], default: [] }, // the day each extra time was added, so earlier days don't count as missed
  recurrence: { type: Object, required: true },
  reminders: { type: [Number], default: [0] },
  steps: { type: [{ _id: false, id: String, title: String, link: String }], default: [] },
  notes: { type: String, default: '' },
  active: { type: Boolean, default: true },
}, (s) => s.index({ userId: 1, module: 1 }));
