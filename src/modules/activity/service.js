import { Activity } from './model.js';

export const record = (userId, entry, session) => Activity.create([{ userId, ...entry }], { session });
export const list = (userId, { limit = 50, ...filter } = {}) => Activity.find({ ...filter, userId }).sort({ createdAt: -1 }).limit(limit);
