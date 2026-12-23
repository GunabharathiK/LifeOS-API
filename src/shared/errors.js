import { ZodError } from 'zod';
import { logger } from '../config/logger.js';

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
export const notFound = (what = 'Record') => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const badRequest = (message, details) => new AppError(400, 'BAD_REQUEST', message, details);
export const conflict = (code, message, details) => new AppError(409, code, message, details);
export const isDuplicateKey = (err) => err?.code === 11000;

const zodDetails = (err) => err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));

// Express identifies error middleware by its four parameters.
export function errorHandler(err, req, res, _next) {
  let e = err;
  if (err instanceof ZodError) e = new AppError(400, 'VALIDATION', 'Please check the highlighted fields', zodDetails(err));
  else if (err?.name === 'ValidationError') {
    e = new AppError(400, 'VALIDATION', 'Please check the highlighted fields',
      Object.values(err.errors).map((x) => ({ field: x.path, message: x.message })));
  } else if (isDuplicateKey(err)) e = conflict('DUPLICATE', 'This record already exists');
  else if (err?.type === 'entity.too.large') e = new AppError(413, 'TOO_LARGE', 'Request is too large');
  else if (err?.type === 'entity.parse.failed') e = badRequest('Request body is not valid JSON');
  else if (err?.name === 'MulterError') {
    e = err.code === 'LIMIT_FILE_SIZE'
      ? new AppError(413, 'TOO_LARGE', 'File is too large')
      : badRequest('Upload was rejected: too many files or an unexpected field');
  }
  if (!(e instanceof AppError)) {
    logger.error({ name: err?.name, message: err?.message, stack: err?.stack, path: req.path }, 'unhandled error');
    e = new AppError(500, 'INTERNAL', 'Something went wrong on the server. Try again.');
  }
  res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details } });
}
