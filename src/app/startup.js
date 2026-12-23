import { styleText } from 'node:util';

const plain = (_, text) => text;
const color = (style, text) => styleText(style, text, { stream: process.stdout });
const isAtlas = (uri) => /\.mongodb\.net/i.test(uri);

/** What is on and what is not, as [name, value, on]. Never includes keys, passwords or the database address. */
export function describe(env, { database, workerOnly = false }) {
  const jobs = workerOnly || env.RUN_WORKERS;
  return [
    ['Database', `Connected to ${isAtlas(env.MONGODB_URI) ? 'MongoDB Atlas' : 'MongoDB'} (${database})`, true],
    ['Background jobs', jobs ? 'Running (reminders, document reading)' : 'Off here (use npm run worker)', jobs],
    ['File storage', env.FILES_STORAGE === 's3' ? `Private bucket (${env.S3_BUCKET})` : 'Local disk', true],
    ['Google Drive', env.GOOGLE_CLIENT_ID ? 'Configured' : 'Not set up (see docs/MY-FILES.md)', !!env.GOOGLE_CLIENT_ID],
    ['Push notifications', env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY ? 'Configured' : 'Not set up', !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY)],
    ['Virus scanning', env.CLAMAV_HOST ? 'Configured' : 'Not set up', !!env.CLAMAV_HOST],
    ['AI extraction', env.AI_EXTRACTION_ENABLED && env.ANTHROPIC_API_KEY ? `On (${env.AI_MODEL})` : 'Off', !!(env.AI_EXTRACTION_ENABLED && env.ANTHROPIC_API_KEY)],
  ];
}

export function banner(env, { version, seconds, workerOnly = false, colors = true, ...rest }) {
  const c = colors ? color : plain;
  const row = (mark, name, value) => `  ${mark} ${c('dim', name.padEnd(20))}${value}`;
  const rows = [
    ...(workerOnly ? [] : [row(' ', 'API', c('cyan', `http://localhost:${env.PORT}/api`)), row(' ', 'Web app', c('cyan', env.CLIENT_ORIGINS[0])), row(' ', 'Port', String(env.PORT))]),
    row(' ', 'Environment', env.NODE_ENV), row(' ', 'Node.js', process.version), '',
    ...describe(env, { workerOnly, ...rest }).map(([name, value, on]) => row(on ? c('green', '✓') : c('dim', '–'), name, on ? value : c('dim', value))),
  ];
  return ['', `  ${c('bold', 'LifeOS')} ${c('dim', `v${version}`)}  ${c('green', `${workerOnly ? 'Worker' : 'Server'} started in ${seconds.toFixed(1)} s`)}`, '', ...rows, '', c('dim', '  Press Ctrl+C to stop'), ''].join('\n');
}

/** Turns a startup error into a title and what to do about it. */
export function explain(err, env) {
  if (err.code === 'EADDRINUSE') return { title: `Port ${env.PORT} is already in use`, steps: ['LifeOS may already be running in another terminal. Stop it there first.', 'Or set a different PORT in .env.'] };
  if (err.code === 'EACCES') return { title: `Not allowed to use port ${env.PORT}`, steps: ['Set a different PORT in .env.'] };
  if (!/^Mongo/.test(err.name)) return { title: 'The server could not start', steps: [] };
  return { title: 'Cannot reach the database', steps: isAtlas(env.MONGODB_URI)
    ? ['In Atlas, open Network Access and allow every public IP address your network uses. Some networks use several.', 'Check MONGODB_URI in .env, and your internet connection.']
    : ['Make sure MongoDB is running. "npm run dev" in the project folder starts the local one.', 'Check MONGODB_URI in .env.'] };
}
export function failure(err, env, { colors = true } = {}) {
  const c = colors ? color : plain; const { title, steps } = explain(err, env);
  return ['', `  ${c('red', '✗')} ${c('bold', title)}`, '', ...steps.map((s) => `    • ${s}`), ...(steps.length ? [''] : []), c('dim', `    Details: ${err.name}: ${String(err.message).trim()}`), ''].join('\n');
}
