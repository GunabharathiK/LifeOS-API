import { defineModel } from '../../shared/model.js';

export const Activity = defineModel('Activity', 'activities', {
  module: { type: String, required: true },
  action: { type: String, required: true },
  recordId: { type: String, default: null },
  summary: { type: String, required: true },
  data: { type: Object, default: null },
}, (s) => { s.index({ userId: 1, createdAt: -1 }); s.index({ userId: 1, module: 1, recordId: 1, createdAt: -1 }); });
