import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { AppError, conflict, isDuplicateKey } from '../../shared/errors.js';
import { emit } from '../../shared/bus.js';
import { User } from './model.js';

const ROUNDS = env.NODE_ENV === 'test' ? 4 : 12;
// Compared against when the number is unknown, so response time doesn't reveal which numbers exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', ROUNDS);

export const publicUser = (u) => ({ id: u.id, name: u.name, phone: u.phone, timezone: u.timezone, preferences: u.preferences });
export const issueToken = (u) => jwt.sign({ v: u.tokenVersion }, env.JWT_SECRET, { subject: u.id, expiresIn: `${env.SESSION_DAYS}d`, algorithm: 'HS256' });

export async function registrationOpen() {
  return env.ALLOW_REGISTRATION || (await User.estimatedDocumentCount()) === 0;
}
export async function register({ name, phone, password }) {
  if (!(await registrationOpen())) throw new AppError(403, 'REGISTRATION_CLOSED', 'Registration is closed. Log in with the existing account.');
  let user;
  try { user = await User.create({ name, phone, passwordHash: await bcrypt.hash(password, ROUNDS) }); }
  catch (err) { throw isDuplicateKey(err) ? conflict('PHONE_TAKEN', 'An account with this mobile number already exists') : err; }
  await emit('user.created', { userId: user.id, user });
  return user;
}
export async function login({ phone, password }) {
  const user = await User.findOne({ phone }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw new AppError(401, 'BAD_CREDENTIALS', 'Mobile number or password is incorrect');
  return user;
}
export async function userFromToken(token) {
  try {
    const claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    const user = await User.findById(claims.sub);
    return user && user.tokenVersion === claims.v ? user : null;
  } catch (err) {
    if (err instanceof jwt.JsonWebTokenError) return null;
    throw err;
  }
}
export async function updateProfile(user, { preferences, ...rest }) {
  user.set(rest);
  const { notifications, ...prefs } = preferences ?? {};
  for (const [k, v] of Object.entries(prefs)) user.set(`preferences.${k}`, v);
  for (const [k, v] of Object.entries(notifications ?? {})) user.set(`preferences.notifications.${k}`, v);
  return user.save();
}
/** Changing the password signs out every other session. */
export async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw new AppError(400, 'BAD_PASSWORD', 'Current password is incorrect');
  user.passwordHash = await bcrypt.hash(newPassword, ROUNDS);
  user.tokenVersion += 1;
  return user.save();
}
export const revokeSessions = (userId) => User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
/** For actions that need the account password again, such as erasing the vault. */
export const verifyPassword = async (userId, password) => bcrypt.compare(password, (await User.findById(userId).select('+passwordHash')).passwordHash);
export const getUser = (userId) => User.findById(userId);
export const allUsers = () => User.find();
