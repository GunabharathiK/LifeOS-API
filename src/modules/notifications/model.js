import { defineModel, ObjectId } from '../../shared/model.js';

export const Notification = defineModel('Notification', 'notifications', {
  dedupeKey: { type: String, required: true },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  module: { type: String, default: 'planner' },
  type: { type: String, enum: ['reminder', 'deadline', 'alert'], default: 'reminder' },
  link: { type: String, default: '/' },
  status: { type: String, enum: ['unread', 'read', 'snoozed', 'dismissed', 'done'], default: 'unread' },
  firedAt: { type: Date, required: true },
  late: { type: Boolean, default: false }, // the server was off when it was due
  snoozedUntil: { type: Date, default: null },
  taskId: { type: ObjectId, default: null },
  taskDate: { type: String, default: null },
}, (s) => {
  s.index({ userId: 1, dedupeKey: 1 }, { unique: true });
  s.index({ status: 1, snoozedUntil: 1 });
  s.index({ createdAt: 1 }, { expireAfterSeconds: 120 * 86_400 });
});
export const PushSubscription = defineModel('PushSubscription', 'pushSubscriptions', {
  endpoint: { type: String, required: true, unique: true },
  keys: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
});
