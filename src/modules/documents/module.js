import { on } from '../../shared/bus.js';
import { router } from './routes.js';
import * as documents from './service.js';

on('file.removed', ({ fileId }) => documents.forget(fileId));
let running = null;
/** One run at a time in this process; work queued meanwhile is picked up by the same run or the next tick. */
const tick = () => (running ??= documents.recover().then(documents.drain).finally(() => { running = null; }));
export default { name: 'documents', path: '/documents', router, search: documents.search, dashboard: documents.dashboard, tick, tickMs: 2000 };
