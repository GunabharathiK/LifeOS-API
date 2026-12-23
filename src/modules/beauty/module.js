import { dashboard, fileUses, search } from './service.js';
import { router } from './routes.js';

export default { name: 'beauty', path: '/beauty', router, search, fileUses, dashboard };
