import { MongoMemoryReplSet } from 'mongodb-memory-server';

export default async function setup({ provide }) {
  const db = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', args: ['--wiredTigerCacheSizeGB', '0.25'] }, instanceOpts: [{ launchTimeout: 60_000 }] });
  provide('mongoUri', db.getUri());
  return () => db.stop();
}
