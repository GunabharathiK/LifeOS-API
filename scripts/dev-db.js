// Local MongoDB replica set for development, so no MongoDB install or Atlas account is needed.
// Data is kept in .data/mongo. Does nothing when MONGODB_URI points somewhere else, such as Atlas.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../.env'), quiet: true });
const uri = process.env.MONGODB_URI;
if (uri && !/@?(127\.0\.0\.1|localhost):27018\b/.test(uri)) {
  console.log('Using the database set in .env, so the local one is not started.');
  // Stay alive: "npm run dev" stops everything when one of its parts exits.
  await new Promise(() => { setInterval(() => {}, 2 ** 30); });
}
const { MongoMemoryReplSet } = await import('mongodb-memory-server');
const dbPath = path.resolve(here, '../.data/mongo');
fs.mkdirSync(dbPath, { recursive: true });
const db = await MongoMemoryReplSet.create({
  replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger', args: ['--wiredTigerCacheSizeGB', '0.5'] },
  instanceOpts: [{ port: 27018, dbPath, storageEngine: 'wiredTiger', launchTimeout: 60_000 }],
});
console.log(`Development MongoDB ready: ${db.getUri('life_organizer')}`);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await db.stop({ doCleanup: false });
    process.exit(0);
  });
}
