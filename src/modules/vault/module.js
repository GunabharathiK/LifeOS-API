import { router } from './routes.js';

// No search or dashboard hook on purpose: nothing from the vault appears outside the vault.
export default { name: 'vault', path: '/vault', router };
