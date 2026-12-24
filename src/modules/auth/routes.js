import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { idParams, validate } from '../../shared/validation.js';
import { COOKIE, cookieOptions, requireAuth } from './middleware.js';
import { loginSchema, passkeyAddSchema, passkeyLoginSchema, passkeyStartSchema, passwordSchema, profileSchema, registerSchema } from './schemas.js';
import * as passkeys from './passkeys.js';
import * as auth from './service.js';

export const router = Router();
const limiter = rateLimit({
  windowMs: 15 * 60_000, limit: env.NODE_ENV === 'test' ? 1000 : 20, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again in 15 minutes.' } },
});
const signIn = (res, user, status = 200) => res.status(status)
  .cookie(COOKIE, auth.issueToken(user), { ...cookieOptions, maxAge: env.SESSION_DAYS * 86_400_000 })
  .json({ user: auth.publicUser(user) });

router.get('/status', async (_req, res) => res.json({ registrationOpen: await auth.registrationOpen(), passkeys: await passkeys.anyPasskeys() }));
router.post('/register', limiter, validate({ body: registerSchema }), async (req, res) => signIn(res, await auth.register(req.valid.body), 201));
router.post('/login', limiter, validate({ body: loginSchema }), async (req, res) => signIn(res, await auth.login(req.valid.body)));
router.post('/passkeys/login/start', limiter, async (req, res) => res.json(await passkeys.startLogin(req.get('origin'))));
router.post('/passkeys/login', limiter, validate({ body: passkeyLoginSchema }), async (req, res) => signIn(res, await passkeys.finishLogin(req.valid.body.response, req.get('origin'))));
router.get('/passkeys', requireAuth, async (req, res) => res.json(await passkeys.list(req.user.id)));
router.post('/passkeys/start', requireAuth, limiter, validate({ body: passkeyStartSchema }), async (req, res) => res.json(await passkeys.startAdding(req.user, req.valid.body.password, req.get('origin'))));
router.post('/passkeys', requireAuth, validate({ body: passkeyAddSchema }), async (req, res) => {
  const { id, name } = await passkeys.finishAdding(req.user, req.valid.body, req.get('origin'));
  res.status(201).json({ id, name });
});
router.delete('/passkeys/:id', requireAuth, validate({ params: idParams }), async (req, res) => { await passkeys.remove(req.user.id, req.valid.params.id); res.status(204).end(); });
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
