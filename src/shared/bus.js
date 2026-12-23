/** In-process event bus. Lets modules react to each other without importing each other. */
const handlers = new Map();
export const on = (event, fn) => { handlers.set(event, [...(handlers.get(event) ?? []), fn]); };
export async function emit(event, payload) { for (const fn of handlers.get(event) ?? []) await fn(payload); }
