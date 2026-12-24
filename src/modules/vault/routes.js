import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { idParams, validate } from '../../shared/validation.js';
import * as s from './schemas.js';
import * as vault from './service.js';

export const router = Router();
const limiter = (limit, windowMs, options) => rateLimit({
  windowMs, limit: env.NODE_ENV === 'test' ? 100_000 : limit, standardHeaders: true, legacyHeaders: false, ...options,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Wait a few minutes and try again.' } },
});
// Wrong master passwords are also counted in the database, which a restart doesn't reset (see checkProof).
const guess = limiter(30, 15 * 60_000, { skipSuccessfulRequests: true });
router.use(limiter(300, 60_000));

const body = (schema) => validate({ body: schema });
const withId = (schema) => validate({ params: idParams, ...(schema && { body: schema }) });
const done = (res) => res.status(204).end();

// A LifeOS session is enough for these. Those that take a proof check it themselves.
router.get('/', async (req, res) => res.json(await vault.status(req.user.id)));
router.post('/setup', body(s.setupSchema), async (req, res) => res.status(201).json(await vault.setup(req.user.id, req.valid.body)));
router.post('/unlock', guess, body(s.unlockSchema), async (req, res) => res.json(await vault.unlock(req.user.id, req.valid.body)));
router.post('/verify', guess, body(s.verifySchema), async (req, res) => res.json(await vault.verify(req.user.id, req.valid.body)));
router.put('/master', guess, body(s.masterSchema), async (req, res) => res.json(await vault.changeMaster(req.user.id, req.valid.body)));
router.post('/erase', guess, body(s.eraseSchema), async (req, res) => { await vault.erase(req.user, req.valid.body.password); done(res); });

// Everything below also needs the token of an unlocked vault.
router.use(vault.requireVault);
router.post('/lock', body(s.lockSchema), async (req, res) => { await vault.lock(req.user.id, req.vaultTokenHash, req.valid.body.reason); done(res); });
router.patch('/settings', body(s.settingsSchema), async (req, res) => { await vault.updateSettings(req.user.id, req.valid.body); done(res); });
router.put('/recovery', guess, body(s.recoverySchema), async (req, res) => { await vault.changeRecovery(req.user.id, req.valid.body); done(res); });
router.put('/devices', guess, body(s.deviceSchema), async (req, res) => { await vault.addDevice(req.user.id, req.valid.body); done(res); });
router.delete('/devices', body(s.deviceRemoveSchema), async (req, res) => { await vault.removeDevice(req.user.id, req.valid.body.credentialId); done(res); });
router.get('/audit', validate({ query: s.auditQuery }), async (req, res) => res.json(await vault.listAudit(req.user.id, req.valid.query.limit)));
router.post('/backup', guess, body(s.proofSchema), async (req, res) => res.json(await vault.backup(req.user.id, req.valid.body)));
router.post('/restore', body(s.restoreSchema), async (req, res) => { await vault.restore(req.user.id, req.valid.body); done(res); });

router.get('/records', async (req, res) => res.json(await vault.listRecords(req.user.id)));
router.post('/records', body(s.recordCreateSchema), async (req, res) => res.status(201).json(await vault.createRecord(req.user.id, req.valid.body)));
router.put('/records/:id', withId(s.recordUpdateSchema), async (req, res) => res.json(await vault.updateRecord(req.user.id, req.valid.params.id, req.valid.body)));
router.put('/records/:id/favorite', withId(s.favoriteSchema), async (req, res) => res.json(await vault.setFavorite(req.user.id, req.valid.params.id, req.valid.body.favorite)));
router.post('/records/:id/access', withId(), async (req, res) => res.json(await vault.markAccessed(req.user.id, req.valid.params.id)));
router.delete('/records/:id', withId(), async (req, res) => { await vault.removeRecord(req.user.id, req.valid.params.id); done(res); });

router.post('/categories', body(s.categoryCreateSchema), async (req, res) => res.status(201).json(await vault.createCategory(req.user.id, req.valid.body)));
router.put('/categories/:id', withId(s.categoryUpdateSchema), async (req, res) => res.json(await vault.updateCategory(req.user.id, req.valid.params.id, req.valid.body)));
router.delete('/categories/:id', withId(), async (req, res) => { await vault.removeCategory(req.user.id, req.valid.params.id); done(res); });
