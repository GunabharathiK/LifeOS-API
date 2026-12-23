import { dashboard, search } from './service.js';
import { router } from './routes.js';

export default { name: 'habits', path: '/habits', router, search, dashboard };
