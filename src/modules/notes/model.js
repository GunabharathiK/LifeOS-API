import { defineModel, ObjectId } from '../../shared/model.js';

export const Note = defineModel('Note', 'notes', {
  kind: { type: String, enum: ['note', 'question'], default: 'note' },
  title: { type: String, required: true },
  body: { type: String, default: '' },
  topic: { type: String, default: '' },
  confidence: { type: String, enum: ['new', 'practising', 'confident'], default: 'new' },
  relatedId: { type: ObjectId, default: null },
}, (s) => s.index({ userId: 1, kind: 1, topic: 1 }));
