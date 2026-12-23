import { dashboard, fileUses, search } from './service.js';
import { router } from './routes.js';

export default { name: 'wardrobe', path: '/wardrobe', router, search, fileUses, dashboard };
