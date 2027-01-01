import type { PushMessage } from '../../shared/message.js';
import { withTimeLimit } from '../../shared/time-limit.js';
import type { NotificationContent, PushWorkerOptions } from './install.js';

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
  if (content === 'handled') {
    await satisfyApple(scope.registration, options.fallback);
    return false;
  }
  try {
    await show(scope.registration, content, options.defaults);
  } catch {
    // A browser can refuse the options, as it does `renotify` without a tag.
    await scope.registration.showNotification(options.fallback.title);
  }
  return true;
}

async function decide(
  scope: ServiceWorkerGlobalScope,
  { notification, fallback }: PushWorkerOptions,
  payload: unknown,
): Promise<NotificationContent | 'handled'> {
  try {
    const content = notification
      ? await withTimeLimit(
          scope.clients
            .matchAll({ type: 'window', includeUncontrolled: true })
            .then((windows) => notification(payload, { windows })),
          DECIDE_TIMEOUT_MS,
        )
      : fromPushMessage(payload);
    if (content === 'handled') return content;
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

function show(
  registration: ServiceWorkerRegistration,
  { title, url, options }: NotificationContent,
  defaults: NotificationContent['options'],
): Promise<void> {
  return registration.showNotification(title, {
    ...defaults,
    ...defined(options),
    data: { ...defaults?.data, ...options?.data, url },
  } as NotificationOptions);
}

/** Without the fields that are undefined, which would hide a default. */
const defined = (fields: object = {}) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );

/**
 * Show and close a silent notification, unless this subscription is known not
 * to be Apple's. An open window already told the user, but WebKit counts only
 * notifications.
 */
async function satisfyApple(
  registration: ServiceWorkerRegistration,
  fallback: NotificationContent,
): Promise<void> {
  const subscription = await withTimeLimit(
    registration.pushManager.getSubscription(),
    ASK_TIMEOUT_MS,
  ).catch(() => null);
  if (
    subscription &&
    !new URL(subscription.endpoint).hostname.endsWith('.push.apple.com')
  ) {
    return;
  }
  await registration.showNotification(fallback.title, {
    tag: HANDLED_TAG,
    silent: true,
  });
  const shown = await registration.getNotifications({ tag: HANDLED_TAG });
  for (const notification of shown) notification.close();
}
