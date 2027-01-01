import {
  keyBytes,
  toSubscriptionJson,
} from '../../shared/browser-subscription.js';
import type { SubscriptionStore } from '../../shared/subscription.js';
import { withTimeLimit } from '../../shared/time-limit.js';
import { type PushSupport, pushSupport } from './support.js';

/**
 * For each of the app's callbacks and the browser's answers. Calls run one after
 * another, so one that never settled would stop every later one.
 */
const TIMEOUT_MS = 10_000;
/** The browser asks its push service, perhaps over a poor connection. */
const SUBSCRIBE_TIMEOUT_MS = 30_000;

export interface PushClientOptions extends SubscriptionStore {
  /** Delete the stored subscription. */
  remove: (endpoint: string) => Promise<void>;
  /**
   * Default: navigator.serviceWorker.ready, given up on after 10 s. The app
   * registers the worker.
   */
  registration?: () => Promise<ServiceWorkerRegistration | undefined>;
}

export type SubscribeFailure =
  | 'unsupported'
  /** Blocked. Only the browser's settings can change it. */
  | 'denied'
  /** The prompt was closed without an answer. */
  | 'dismissed'
  /** publicKey() gave null. */
  | 'not-configured'
  /** None was ready within 10 s, or none was registered. */
  | 'no-worker'
  /** The browser or its push service refused, or took over 30 s. */
  | 'refused'
  /** publicKey() or save() failed, or took over 10 s. */
  | 'not-saved';

export type SubscribeResult =
  { ok: true } | { ok: false; reason: SubscribeFailure; error?: unknown };

export type RepairResult =
  SubscribeResult | { ok: false; reason: 'not-wanted' | 'no-permission' };

export interface PushStatus {
  support: PushSupport;
  permission: NotificationPermission;
  /** Subscribed with the key that the server uses now. */
  subscribed: boolean;
}

export interface PushClient {
  /** Call directly from a click handler. Asks for permission if needed. */
  subscribe(): Promise<SubscribeResult>;
  /**
   * Restore a lost subscription. Call on each page load while signed in, with
   * the app's own record of whether notifications are on. Never prompts and
   * never rejects.
   */
  repair(wanted: boolean): Promise<RepairResult>;
  /**
   * Tells the server first. The browser's subscription goes even if that fails.
   * `removedFromServer` is also false if the browser did not say what it has.
   */
  unsubscribe(): Promise<{ removedFromServer: boolean }>;
  /** For a settings page. Never prompts, and waits for a repair in progress. */
  status(): Promise<PushStatus>;
}

/** Push subscriptions for this browser. Calls on one client run one after another. */
export function createPushClient(options: PushClientOptions): PushClient {
  let last: Promise<unknown> = Promise.resolve();

  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = last.then(work);
    last = turn.catch(() => {});
    return turn;
  }

  return {
    async subscribe() {
      if (pushSupport() !== 'supported') {
        return { ok: false, reason: 'unsupported' };
      }
      let { permission } = Notification;
      if (permission === 'default') {
        // Before anything is awaited, since iOS prompts only during a user
        // gesture, and outside the queue, since a prompt can stay open.
        permission = await Notification.requestPermission().catch(
          () => 'default' as const,
        );
      }
      if (permission === 'granted') {
        return inTurn(() => ensureSubscribed(options));
      }
      return {
        ok: false,
        reason: permission === 'denied' ? 'denied' : 'dismissed',
      };
    },

    repair(wanted) {
      return inTurn(async () => {
        if (!wanted) return { ok: false, reason: 'not-wanted' };
        if (pushSupport() !== 'supported') {
          return { ok: false, reason: 'unsupported' };
        }
        if (Notification.permission !== 'granted') {
          return { ok: false, reason: 'no-permission' };
        }
        return ensureSubscribed(options);
      });
    },

    unsubscribe() {
      return inTurn(async () => {
        let subscription: PushSubscription | null;
        try {
          subscription = await currentSubscription(options);
        } catch {
          return { removedFromServer: false };
        }
        if (!subscription) return { removedFromServer: true };
        const { endpoint } = subscription;
        const removedFromServer = await within(() =>
          options.remove(endpoint),
        ).then(
          () => true,
          () => false,
        );
        await within(() => subscription.unsubscribe()).catch(() => false);
        return { removedFromServer };
      });
    },

    status() {
      return inTurn(async () => {
        const support = pushSupport();
        const permission =
          support === 'supported' ? Notification.permission : 'default';
        return {
          support,
          permission,
          subscribed:
            permission === 'granted' && (await hasLiveSubscription(options)),
        };
      });
    },
  };
}

/** Run `work`, and reject if it throws or takes too long. */
function within<T>(work: () => Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  return withTimeLimit((async () => work())(), ms);
}

/**
 * Leave the browser with a subscription for the server's current key, and the
 * server with that subscription. One that is fine is saved again, which
 * restores a row that the server lost.
 */
async function ensureSubscribed(
  options: PushClientOptions,
): Promise<SubscribeResult> {
  const [registration, key] = await Promise.all([
    readyRegistration(options),
    within(options.publicKey).catch((error: unknown) => ({ error })),
  ]);
  // Not only null: a missing field of a JSON answer is undefined.
  if (!key) return { ok: false, reason: 'not-configured' };
  if (typeof key !== 'string') {
    return { ok: false, reason: 'not-saved', error: key.error };
  }
  if (!registration) return { ok: false, reason: 'no-worker' };

  let current: Awaited<ReturnType<typeof subscribeWithKey>>;
  try {
    current = await within(
      () => subscribeWithKey(registration.pushManager, key),
      SUBSCRIBE_TIMEOUT_MS,
    );
  } catch (error) {
    return { ok: false, reason: 'refused', error };
  }
  try {
    const { subscription, replaces } = current;
    await within(() => options.save(subscription, { replaces }));
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: 'not-saved', error };
  }
}

async function subscribeWithKey(manager: PushManager, key: string) {
  const existing = await manager.getSubscription();
  if (existing && usesKey(existing, key)) {
    return { subscription: toSubscriptionJson(existing), replaces: undefined };
  }
  // A browser refuses a second subscription with a different key.
  await existing?.unsubscribe().catch(() => false);
  const created = await manager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(key),
  });
  return {
    subscription: toSubscriptionJson(created),
    replaces: existing?.endpoint,
  };
}

/** A browser that hides the key is assumed to have the right one. */
function usesKey(subscription: PushSubscription, key: string): boolean {
  const used = subscription.options?.applicationServerKey;
  if (!used) return true;
  return new Uint8Array(used).toString() === keyBytes(key).toString();
}

async function readyRegistration(
  options: PushClientOptions,
): Promise<ServiceWorkerRegistration | undefined> {
  try {
    // `ready` never settles on a page without a worker.
    return await within(
      options.registration ?? (() => navigator.serviceWorker.ready),
    );
  } catch {
    return undefined;
  }
}

/**
 * This browser's subscription, without waiting for a worker that is not there.
 * Rejects if the browser does not say.
 */
async function currentSubscription(
  options: PushClientOptions,
): Promise<PushSubscription | null> {
  if (pushSupport() !== 'supported') return null;
  return within(async () => {
    const registration = options.registration
      ? await options.registration()
      : await navigator.serviceWorker.getRegistration();
    return (await registration?.pushManager.getSubscription()) ?? null;
  });
}

async function hasLiveSubscription(
  options: PushClientOptions,
): Promise<boolean> {
  const subscription = await currentSubscription(options).catch(() => null);
  if (!subscription) return false;
  try {
    const key = await within(options.publicKey);
    return !!key && usesKey(subscription, key);
  } catch {
    // Without the server's answer, what the browser has is the best guess.
    return true;
  }
}
