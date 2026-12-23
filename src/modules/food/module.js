import * as food from './service.js';
import { router } from './routes.js';

export default { name: 'food', path: '/food', router, search: food.search, fileUses: food.fileUses, dashboard: (user, { today }) => food.mealsBetween(user.id, today, today) };
