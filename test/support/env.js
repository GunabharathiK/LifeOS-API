import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-validation';
process.env.STORAGE_DIR = path.join(os.tmpdir(), `mlo-test-${process.pid}`);
process.env.AI_EXTRACTION_ENABLED = 'false';
process.env.VAPID_PUBLIC_KEY = 'test-public';
process.env.VAPID_PRIVATE_KEY = 'test-private';
process.env.GOOGLE_CLIENT_ID = 'test-client';
process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64url');
