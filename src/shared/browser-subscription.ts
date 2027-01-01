import type { SubscriptionJson } from './subscription.js';

/** The parts of PushSubscription used here, in page and worker alike. */
interface BrowserSubscription {
  readonly endpoint: string;
  toJSON(): { keys?: Record<string, string> };
}

export function toSubscriptionJson(
  subscription: BrowserSubscription,
): SubscriptionJson {
  const { p256dh, auth } = subscription.toJSON().keys ?? {};
  if (!p256dh || !auth) throw new Error('The push subscription has no keys');
  return { endpoint: subscription.endpoint, keys: { p256dh, auth } };
}

/** A base64url VAPID key as PushManager.subscribe() takes it. */
export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const base64 = key.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}
