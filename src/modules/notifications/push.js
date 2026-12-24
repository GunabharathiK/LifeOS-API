import { sendNotification } from 'web-push';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { timeKey } from '../../shared/dates.js';
import { PushSubscription } from './model.js';

export const pushConfigured = () => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
// How long the push service keeps trying a phone that is off or offline. Matches how late a reminder may still fire.
const KEEP_TRYING = 12 * 3600;
/** Swapped in tests. */
export const transport = { send: sendNotification };

// The server posts to the endpoint a browser gives it, so only real push services are accepted.
const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];
export function isPushEndpoint(url) {
  if (!URL.canParse(url)) return false;
  const u = new URL(url);
  return u.protocol === 'https:' && !u.port && HOSTS.some((h) => h.test(u.hostname));
}
export function inQuietHours({ quietFrom, quietTo }, tz, now) {
  if (!quietFrom || !quietTo || quietFrom === quietTo) return false;
  const t = timeKey(tz, now);
  return quietFrom < quietTo ? t >= quietFrom && t < quietTo : t >= quietFrom || t < quietTo;
}
export async function pushToUser(user, payload) {
  if (!pushConfigured()) return 0;
  const vapidDetails = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  const subs = await PushSubscription.find({ userId: user.id });
  const sent = await Promise.all(subs.map(async (s) => {
    try {
      await transport.send({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, JSON.stringify(payload), { vapidDetails, TTL: KEEP_TRYING, urgency: 'high', timeout: 10_000 });
      return true;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) await s.deleteOne(); // the browser unsubscribed
      else logger.warn({ statusCode: err.statusCode, message: err.message }, 'push delivery failed');
      return false;
    }
  }));
  return sent.filter(Boolean).length;
}
