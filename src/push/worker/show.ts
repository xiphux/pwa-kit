import type { PushMessage } from '../../shared/message.js';
import { withTimeLimit } from '../../shared/time-limit.js';
import type {
  NotificationContent,
  PushNotification,
  PushWorkerOptions,
} from './install.js';
import { appWindows } from './windows.js';

const DECIDE_TIMEOUT_MS = 3000;
/** Of the time in which WebKit wants to see a notification. */
const ASK_TIMEOUT_MS = 1000;
const HANDLED_TAG = 'pwa-kit:handled';

/**
 * Show the notification for a push. Something is shown whatever goes wrong,
 * because WebKit removes a subscription after three pushes that show nothing.
 * Resolves whether a notification was left up.
 */
export async function showPush(
  scope: ServiceWorkerGlobalScope,
  options: PushWorkerOptions,
  data: PushMessageData | null,
): Promise<boolean> {
  const content = await decide(scope, options, readPayload(data));
  if (content.handled) {
    if (await mayBeApple(scope.registration)) {
      await showAndClose(scope.registration, content, options);
    }
    return false;
  }
  await show(scope.registration, content, options);
  return true;
}

async function decide(
  scope: ServiceWorkerGlobalScope,
  { notification, fallback }: PushWorkerOptions,
  payload: unknown,
): Promise<PushNotification> {
  try {
    const content = notification
      ? await withTimeLimit(
          appWindows(scope).then((windows) =>
            notification(payload, { windows }),
          ),
          DECIDE_TIMEOUT_MS,
        )
      : fromPushMessage(payload);
    return typeof content?.title === 'string' && content.title
      ? content
      : fallback;
  } catch {
    return fallback;
  }
}

function readPayload(data: PushMessageData | null): unknown {
  if (!data) return undefined;
  try {
    return data.json();
  } catch {
    return data.text();
  }
}

function fromPushMessage(payload: unknown): NotificationContent | undefined {
  const message = payload as Partial<PushMessage> | null | undefined;
  if (typeof message?.title !== 'string') return undefined;
  const text = (value: unknown) =>
    typeof value === 'string' ? value : undefined;
  return {
    title: message.title,
    url: text(message.url),
    options: { body: text(message.body), tag: text(message.tag) },
  };
}

/** A browser can refuse the options, as it does `renotify` without a tag. */
async function show(
  registration: ServiceWorkerRegistration,
  { title, url, options }: NotificationContent,
  { defaults, fallback }: PushWorkerOptions,
): Promise<void> {
  try {
    await registration.showNotification(title, {
      ...defaults,
      ...defined(options),
      data: { ...defaults?.data, ...options?.data, ...defined({ url }) },
    } as NotificationOptions);
  } catch {
    await registration.showNotification(fallback.title);
  }
}

/** Without the fields that are undefined, which would hide a default. */
const defined = (fields: object = {}) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );

/** Whether WebKit's limit applies: yes, unless the push service is known to be another. */
async function mayBeApple({
  pushManager,
}: ServiceWorkerRegistration): Promise<boolean> {
  const subscription = await withTimeLimit(
    pushManager.getSubscription(),
    ASK_TIMEOUT_MS,
  ).catch(() => null);
  return (
    !subscription ||
    new URL(subscription.endpoint).hostname.endsWith('.push.apple.com')
  );
}

/**
 * Show a notification that the user does not need, and take it out of the tray.
 * iOS shows its banner all the same, so it has the real content. It has a tag
 * of its own, or it would take an unread notification with the same tag along.
 */
async function showAndClose(
  registration: ServiceWorkerRegistration,
  content: NotificationContent,
  options: PushWorkerOptions,
): Promise<void> {
  const quiet = { tag: HANDLED_TAG, silent: true };
  // A browser refuses a silent notification that vibrates.
  const { vibrate: _, ...defaults } = (options.defaults ?? {}) as Vibrating;
  const { vibrate: __, ...own } = (content.options ?? {}) as Vibrating;
  await show(
    registration,
    { ...content, options: { ...own, ...quiet } },
    { ...options, defaults },
  );
  const shown = await registration.getNotifications({ tag: HANDLED_TAG });
  for (const notification of shown) notification.close();
}
type Vibrating = NonNullable<NotificationContent['options']> & {
  vibrate?: unknown;
};
