import { CLAIM_TAP, messageType } from '../../shared/protocol.js';
import type { SubscriptionStore } from '../../shared/subscription.js';
import { renewSubscription, type SubscriptionChange } from './renew.js';
import { showPush } from './show.js';
import { openTap } from './tap.js';
import { createTapRecord } from './tap-record.js';

export interface NotificationContent {
  title: string;
  /** Same-origin path that a tap opens. Without one, a tap only brings the app forward. */
  url?: string;
  options?: Omit<NotificationOptions, 'data'> & {
    renotify?: boolean;
    data?: Record<string, unknown>;
  };
}

export interface PushWorkerOptions {
  /** Shown if a message cannot be read, or `notification` fails or takes over 3 s. */
  fallback: NotificationContent;
  /** Merged under every notification's options, for example the icon. */
  defaults?: NotificationContent['options'];
  /**
   * What to show for a message: its parsed JSON, or its text if it is not JSON.
   * Default: read it as a PushMessage. 'handled' says that an open window has
   * already told the user.
   */
  notification?: (
    payload: unknown,
    context: { windows: readonly WindowClient[] },
  ) =>
    | NotificationContent
    | 'handled'
    | Promise<NotificationContent | 'handled'>;
  /** Where a tap goes. Default: the `url` that the notification was shown with. */
  tapUrl?: (notification: Notification) => string | null;
  /** Runs inside the event's waitUntil, for example to update an icon badge. */
  onTrayChange?: (change: 'shown' | 'removed') => void | Promise<void>;
  /** Lets the worker replace a lost subscription without waiting for the page. */
  resubscribe?: SubscriptionStore;
}

/** Adds the push listeners. Call once, while the worker's script first runs. */
export function installPush(
  scope: ServiceWorkerGlobalScope,
  options: PushWorkerOptions,
): void {
  const taps = createTapRecord(scope.caches);

  async function trayChanged(change: 'shown' | 'removed') {
    try {
      await options.onTrayChange?.(change);
    } catch {
      // The notification is what matters, and it is done.
    }
  }

  async function tapped(notification: Notification) {
    try {
      await openTap(scope, taps, notification, options.tapUrl);
    } finally {
      await trayChanged('removed');
    }
  }

  scope.addEventListener('push', (event) => {
    event.waitUntil(
      showPush(scope, options, event.data).then((shown) =>
        shown ? trayChanged('shown') : undefined,
      ),
    );
  });

  scope.addEventListener('notificationclick', (event) => {
    event.notification.close();
    event.waitUntil(tapped(event.notification));
  });

  scope.addEventListener('notificationclose', (event) => {
    event.waitUntil(trayChanged('removed'));
  });

  scope.addEventListener('pushsubscriptionchange', (event) => {
    event.waitUntil(
      renewSubscription(
        scope.registration.pushManager,
        event as SubscriptionChange,
        options.resubscribe,
      ),
    );
  });

  scope.addEventListener('message', (event) => {
    if (messageType(event.data) !== CLAIM_TAP) return;
    const port = event.ports[0];
    event.waitUntil(taps.claim().then((tap) => port?.postMessage(tap)));
  });
}
