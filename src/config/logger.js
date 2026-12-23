import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : 'info',
  redact: ['password', '*.password', 'token', '*.token', 'headers.cookie', '*.headers.cookie'],
});
