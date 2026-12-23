import { seedDefaults } from './service.js';
import { router } from './routes.js';

export default { name: 'categories', path: '/categories', router, onUserCreated: ({ userId }) => seedDefaults(userId) };
