import {
  keyBytes,
  toSubscriptionJson,
} from '../../shared/browser-subscription.js';
import type { SubscriptionStore } from '../../shared/subscription.js';

/** Firefox sends the event without either subscription. */
export interface SubscriptionChange extends ExtendableEvent {
  readonly oldSubscription?: PushSubscription | null;
  readonly newSubscription?: PushSubscription | null;
}

/**
 * Replace a subscription that the browser dropped or changed, and tell the
 * server if the app gave a way to. Never rejects: the page repairs what fails
 * here when it is next opened.
 */
export async function renewSubscription(
  manager: PushManager,
  { oldSubscription, newSubscription }: SubscriptionChange,
  store: SubscriptionStore | undefined,
): Promise<void> {
  try {
    const current =
      newSubscription ??
      (await manager.getSubscription()) ??
      (await subscribeAgain(manager, oldSubscription, store));
    if (!current || !store) return;
    const replaced = oldSubscription?.endpoint;
    await store.save(toSubscriptionJson(current), {
      replaces: replaced === current.endpoint ? undefined : replaced,
    });
  } catch {
    // As above.
  }
}

async function subscribeAgain(
  manager: PushManager,
  old: PushSubscription | null | undefined,
  store: SubscriptionStore | undefined,
): Promise<PushSubscription | null> {
  let key: BufferSource | null = old?.options.applicationServerKey ?? null;
  if (!key) {
    const served = await store?.publicKey();
    key = served ? keyBytes(served) : null;
  }
  if (!key) return null;
  return manager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
}
