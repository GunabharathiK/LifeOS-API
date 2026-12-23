import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors.js';
import { userFromToken } from './service.js';

export const COOKIE = 'mlo_session';
export const cookieOptions = { httpOnly: true, sameSite: env.COOKIE_SECURE ? 'none' : 'lax', secure: env.COOKIE_SECURE, path: '/api' };

export async function requireAuth(req, _res, next) {
  const user = req.cookies[COOKIE] ? await userFromToken(req.cookies[COOKIE]) : null;
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in');
  req.user = user;
  next();
}

/** A cross-site page can't add a custom header without a CORS preflight, which only allowed origins pass. */
export function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  const sameHost = origin && URL.canParse(origin) && new URL(origin).host === req.get('host');
  if (req.get('x-requested-with') !== 'mlo' || (origin && !sameHost && !env.CLIENT_ORIGINS.includes(origin))) {
    throw new AppError(403, 'CSRF', 'Request blocked');
  }
  next();
}
