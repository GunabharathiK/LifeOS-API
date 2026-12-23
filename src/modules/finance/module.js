import * as finance from './service.js';
import { router } from './routes.js';

export default { name: 'finance', path: '/finance', router, search: finance.search, fileUses: finance.fileUses, dashboard: (user) => finance.overview(user), tick: finance.tick, tickMs: 60_000 };
