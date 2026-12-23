import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
if (process.env.NODE_ENV !== 'test') dotenv.config({ path: path.join(serverRoot, '.env'), quiet: true });

const flag = (fallback) =>
  z.enum(['true', 'false']).default(fallback ? 'true' : 'false').transform((v) => v === 'true');
const optional = z.string().trim().optional().transform((v) => v || undefined);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  MONGODB_URI: z.string().default('mongodb://127.0.0.1:27018/life_organizer?replicaSet=rs0'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  SESSION_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  CLIENT_ORIGINS: z.string().default('http://localhost:5173').transform((s) => s.split(',').map((v) => v.trim()).filter(Boolean)),
  CLIENT_DIST: z.string().default('../LifeOS-UI/dist').transform((p) => path.resolve(serverRoot, p)),
  COOKIE_SECURE: flag(false),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  API_RATE_LIMIT: z.coerce.number().int().min(1).default(600), // requests a minute from one address
  ALLOW_REGISTRATION: flag(false),
  RUN_WORKERS: flag(true),
  DEFAULT_TIMEZONE: z.string().default('Asia/Kolkata'),
  STORAGE_DIR: z.string().default('storage').transform((p) => path.resolve(serverRoot, p)),
  MAX_UPLOAD_MB: z.coerce.number().min(1).max(50).default(15),
  // My Files: where contents are kept, and how much is accepted
  FILES_STORAGE: z.enum(['local', 's3']).default('local'),
  S3_ENDPOINT: optional,
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: optional,
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  S3_FORCE_PATH_STYLE: flag(false),
  FILES_MAX_MB: z.coerce.number().min(1).max(200).default(50),
  FILES_QUOTA_MB: z.coerce.number().min(0).default(0), // 0 means no limit
  CLAMAV_HOST: optional,
  CLAMAV_PORT: z.coerce.number().int().default(3310),
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  GOOGLE_REDIRECT_URI: optional,
  TOKEN_ENCRYPTION_KEY: optional,
  VAPID_PUBLIC_KEY: optional,
  VAPID_PRIVATE_KEY: optional,
  VAPID_SUBJECT: z.string().default('mailto:owner@example.com'),
  ANTHROPIC_API_KEY: optional,
  AI_EXTRACTION_ENABLED: flag(false),
  AI_MODEL: z.string().default('claude-opus-5-6'),
}).superRefine((v, ctx) => {
  const need = (names, why) => names.filter((n) => !v[n]).forEach((n) => ctx.addIssue({ code: 'custom', path: [n], message: `is required ${why}` }));
  if (v.FILES_STORAGE === 's3') need(['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'], 'when FILES_STORAGE=s3');
  if (v.GOOGLE_CLIENT_ID || v.GOOGLE_CLIENT_SECRET) need(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'TOKEN_ENCRYPTION_KEY'], 'to connect Google Drive (npm run setup makes TOKEN_ENCRYPTION_KEY)');
  if (v.TOKEN_ENCRYPTION_KEY && Buffer.from(v.TOKEN_ENCRYPTION_KEY, 'base64url').length !== 32) ctx.addIssue({ code: 'custom', path: ['TOKEN_ENCRYPTION_KEY'], message: 'must be 32 random bytes in base64url' });
  if (v.NODE_ENV === 'production' && !v.COOKIE_SECURE) {
    ctx.addIssue({ code: 'custom', path: ['COOKIE_SECURE'], message: 'must be true in production (serve over HTTPS)' });
  }
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment configuration:\n${lines}\nRun "npm run setup" or see .env.example`);
}
export const env = Object.freeze(parsed.data);
export { serverRoot };
