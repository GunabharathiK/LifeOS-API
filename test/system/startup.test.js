import { describe, expect, it } from 'vitest';
import { banner, failure } from '../../src/app/startup.js';

const env = { NODE_ENV: 'development', PORT: 4000, CLIENT_ORIGINS: ['http://localhost:5173'], MONGODB_URI: 'mongodb+srv://me:db-secret@cluster.abc.mongodb.net/life', RUN_WORKERS: true, FILES_STORAGE: 's3', S3_BUCKET: 'my-files', S3_SECRET_ACCESS_KEY: 's3-secret', GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'g-secret', JWT_SECRET: 'jwt-secret', AI_EXTRACTION_ENABLED: false };
const about = { version: '1.0.0', seconds: 2.34, database: 'life', colors: false };

describe('startup messages', () => {
  it('says what is running, without secrets', () => {
    const text = banner(env, about);
    for (const part of ['Server started in 2.3 s', 'http://localhost:4000/api', 'http://localhost:5173', 'MongoDB Atlas (life)', '✓ Google Drive', '– Virus scanning', 'my-files']) expect(text).toContain(part);
    expect(text).not.toMatch(/secret|abc\.mongodb/);
  });
  it('shows no address for a worker, which has none', () => { const text = banner(env, { ...about, workerOnly: true }); expect(text).toContain('Worker started'); expect(text).not.toContain('localhost'); });
  it('explains the common failures', () => {
    const say = (err, e = env) => failure(Object.assign(new Error('x'), err), e, { colors: false });
    expect(say({ code: 'EADDRINUSE' })).toContain('Port 4000 is already in use'); expect(say({ name: 'MongoNetworkError' })).toContain('Network Access');
    expect(say({ name: 'MongoServerSelectionError' }, { ...env, MONGODB_URI: 'mongodb://127.0.0.1/x' })).toContain('Make sure MongoDB is running'); expect(say({ name: 'TypeError' })).toContain('could not start');
  });
});
