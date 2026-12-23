import fs from 'node:fs';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createApp } from './app/app.js';
import { startScheduler } from './app/scheduler.js';
import { banner, describe, explain, failure } from './app/startup.js';

const workerOnly = process.argv.includes('--worker');
// People read the terminal in development; in production, log tools read one JSON line per event.
const readable = env.NODE_ENV === 'development';
function fail(err) {
  // The driver's message can name hosts but never includes the password.
  if (readable) console.error(failure(err, env));
  else { const { title, steps } = explain(err, env); logger.fatal({ name: err.name, reason: err.message }, [title, ...steps].join('. ')); }
  process.exit(1);
}
function announce() {
  const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const about = { version, seconds: process.uptime(), workerOnly, database: mongoose.connection.name };
  if (readable) console.log(banner(env, about));
  else logger.info({ version, environment: env.NODE_ENV, ...(!workerOnly && { port: env.PORT }), ...Object.fromEntries(describe(env, about).map(([name, value]) => [name, value])) }, workerOnly ? 'Worker started' : `API listening on port ${env.PORT}`);
}

try { await connectDb(); } catch (err) { fail(err); }
let stopScheduler = () => {};
function started() {
  if (workerOnly || env.RUN_WORKERS) stopScheduler = startScheduler();
  announce();
}
// Express hands a failure to listen, such as a port in use, to the same callback.
const server = workerOnly ? null : createApp().listen(env.PORT, (err) => (err ? fail(err) : started()));
if (workerOnly) started();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    stopScheduler();
    if (readable) console.log('\n  Stopping LifeOS\n');
    const done = () => disconnectDb().finally(() => process.exit(0));
    if (server) { server.close(done); server.closeIdleConnections(); } else done();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
