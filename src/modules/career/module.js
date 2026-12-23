import { fileUses, search, upcoming } from './service.js';
import { router } from './routes.js';

export default { name: 'career', path: '/career', router, search, fileUses, dashboard: (user, { today }) => upcoming(user, today) };
