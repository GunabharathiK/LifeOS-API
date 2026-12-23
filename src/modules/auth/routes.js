import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { validate } from '../../shared/validation.js';
import { COOKIE, cookieOptions, requireAuth } from './middleware.js';
import { loginSchema, passwordSchema, profileSchema, registerSchema } from './schemas.js';
import * as auth from './service.js';

export const router = Router();
const limiter = rateLimit({
  windowMs: 15 * 60_000, limit: env.NODE_ENV === 'test' ? 1000 : 20, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again in 15 minutes.' } },
});
const signIn = (res, user, status = 200) => res.status(status)
  .cookie(COOKIE, auth.issueToken(user), { ...cookieOptions, maxAge: env.SESSION_DAYS * 86_400_000 })
  .json({ user: auth.publicUser(user) });

router.get('/status', async (_req, res) => res.json({ registrationOpen: await auth.registrationOpen() }));
router.post('/register', limiter, validate({ body: registerSchema }), async (req, res) => signIn(res, await auth.register(req.valid.body), 201));
router.post('/login', limiter, validate({ body: loginSchema }), async (req, res) => signIn(res, await auth.login(req.valid.body)));
router.post('/logout', (_req, res) => res.clearCookie(COOKIE, cookieOptions).status(204).end());
router.post('/logout-all', requireAuth, async (req, res) => {
  await auth.revokeSessions(req.user.id);
  res.clearCookie(COOKIE, cookieOptions).status(204).end();
});
router.get('/me', requireAuth, (req, res) => res.json({ user: auth.publicUser(req.user) }));
router.patch('/me', requireAuth, validate({ body: profileSchema }), async (req, res) =>
  res.json({ user: auth.publicUser(await auth.updateProfile(req.user, req.valid.body)) }));
router.post('/password', requireAuth, limiter, validate({ body: passwordSchema }), async (req, res) =>
  signIn(res, await auth.changePassword(req.user.id, req.valid.body)));
