import { router } from './routes.js';
import * as service from './service.js';

export default { name: 'notifications', path: '/notifications', router, tick: service.tick, tickMs: 20_000 };
