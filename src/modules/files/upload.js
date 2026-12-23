import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { badRequest } from '../../shared/errors.js';

const MB = 1024 * 1024;
const parser = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.MAX_UPLOAD_MB * MB, files: 10, fields: 5 }, defParamCharset: 'utf8' });
const single = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.FILES_MAX_MB * MB, files: 1, fields: 5 }, defParamCharset: 'utf8' });
export const limit = (perMinute, what = 'uploads') => rateLimit({ windowMs: 60_000, limit: env.NODE_ENV === 'test' ? 1000 : perMinute, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: `Too many ${what}. Wait a minute and try again.` } } });
/** Parses up to 10 files from the "files" field into req.files. */
export const receiveFiles = [limit(30), parser.array('files', 10), (req, _res, next) => { if (!req.files?.length) throw badRequest('Choose at least one file'); next(); }];
/** Parses the one file of a My Files upload into req.file. */
export const receiveOne = [limit(120), single.single('file'), (req, _res, next) => { if (!req.file) throw badRequest('The file is missing'); next(); }];
