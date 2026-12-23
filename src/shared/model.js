import mongoose from 'mongoose';

const { Schema } = mongoose;
export const ObjectId = Schema.Types.ObjectId;

/** Defines an owner-scoped model with timestamps and a clean JSON shape. */
export function defineModel(name, collection, fields, configure) {
  const schema = new Schema({ userId: { type: ObjectId, ref: 'User', required: true, index: true }, ...fields }, {
    timestamps: true, collection, minimize: false,
    toJSON: { virtuals: false, versionKey: false, transform: (_d, r) => { r.id = String(r._id); delete r._id; delete r.userId; delete r.storageKey; return r; } },
  });
  configure?.(schema);
  return mongoose.models[name] ?? mongoose.model(name, schema);
}
