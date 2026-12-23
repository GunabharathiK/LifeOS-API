import mongoose from 'mongoose';
import { env } from './env.js';

mongoose.set('strictQuery', true);

export async function connectDb(uri = env.MONGODB_URI) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}
export const disconnectDb = () => mongoose.disconnect();

/** Runs fn(session) atomically; retried by the driver on transient errors, so fn must be free of outside effects. */
export const withTransaction = (fn) => mongoose.connection.transaction(fn);
