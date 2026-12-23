import { logger } from '../config/logger.js';
import { modules } from './modules.js';

/** Runs each module's tick(). A tick must be safe to run twice; overlapping runs are skipped. */
export function startScheduler() {
  const timers = modules.filter((m) => m.tick).map((m) => {
    let busy = false;
    const run = async () => {
      if (busy) return;
      busy = true;
      try { await m.tick(new Date()); }
      catch (err) { logger.error({ module: m.name, message: err.message, stack: err.stack }, 'background tick failed'); }
      finally { busy = false; }
    };
    run();
    return setInterval(run, m.tickMs ?? 30_000);
  });
  return () => timers.forEach(clearInterval);
}
