import { ask } from '../../shared/ask.js';
import {
  CLAIM_TAP,
  isTap,
  messageType,
  TAP,
  type Tap,
  tapCache,
} from '../../shared/protocol.js';

/** Nobody waits for the claim, and the worker may have to start first. */
const CLAIM_TIMEOUT_MS = 10_000;
/** As long as the worker's own record lasts. */
const KEEP_MS = 5 * 60 * 1000;

export interface NotificationTapOptions {
  /**
   * Also call `open` for a tap on the address that is already open, for example
   * to close a dialog over it. Not for the tap that just opened the page there.
   */
  includeCurrent?: boolean;
}

interface Listener {
  open: (url: string) => void;
  includeCurrent: boolean;
}

const listeners = new Set<Listener>();
const opened = new Set<string>();
/**
 * A claimed tap that came while nobody listened, as when an app replaces its
 * launch screen. The worker's record is gone by then, so it waits here.
 */
let kept: { tap: Tap; at: number } | null = null;

/**
 * Call `open` with the same-origin path of a tapped notification, including a
 * tap that launched the app. Not called for the address that is already open,
 * unless `includeCurrent` is set. Returns a function that stops listening.
 *
 * A tap arrives as a message, which is lost if the page is still loading, and
 * as a record that the worker keeps. The record is claimed after a message too,
 * or it would take a later page load somewhere unexpected.
 */
export function onNotificationTap(
  open: (url: string) => void,
  { includeCurrent = false }: NotificationTapOptions = {},
): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }
  const workers = navigator.serviceWorker;
  const listener = { open, includeCurrent };

  function onMessage({ data }: MessageEvent<unknown>) {
    if (messageType(data) !== TAP || !isTap(data)) return;
    deliver(data, 'message');
    claim(workers).catch(() => {});
  }

  listeners.add(listener);
  workers.addEventListener('message', onMessage);
  if (kept && Date.now() - kept.at < KEEP_MS) deliver(kept.tap, 'record');
  kept = null;
  claim(workers).catch(() => {});
  return () => {
    listeners.delete(listener);
    workers.removeEventListener('message', onMessage);
  };
}

/** Take the worker's record. */
async function claim(workers: ServiceWorkerContainer): Promise<void> {
  const registration = await workers.getRegistration();
  if (!registration?.active) return;
  const tap = await ask(
    registration.active,
    { type: CLAIM_TAP },
    CLAIM_TIMEOUT_MS,
  );
  if (isTap(tap)) deliver(tap, 'record');
}

/**
 * Open a tap, once however often it arrives. A record for the current address
 * is most likely what opened the page there, so nobody hears of it. It does not
 * count as opened, since a claim can overtake the same tap's message.
 */
function deliver(tap: Tap, from: 'message' | 'record'): void {
  if (opened.has(tap.id)) return;
  if (listeners.size === 0) {
    kept = { tap, at: Date.now() };
    return;
  }
  const target = new URL(tap.url, location.origin);
  const current = target.href === location.href;
  if (current && from === 'record') return;
  opened.add(tap.id);
  if (target.origin !== location.origin) return;
  for (const { open, includeCurrent } of [...listeners]) {
    if (!current || includeCurrent) open(tap.url);
  }
}

/**
 * Drop a tap that nobody has claimed. Call at sign-out: the record belongs to
 * the browser, and would otherwise reach whoever signs in next. Where no worker
 * covers this page, as on a sign-in page outside its scope, every app on the
 * origin loses its tap, since there is no telling which one is meant.
 */
export async function forgetNotificationTap(): Promise<void> {
  kept = null;
  if (typeof caches === 'undefined') return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const names = registration
      ? [tapCache(registration.scope)]
      : (await caches.keys()).filter((name) => name.startsWith(tapCache('')));
    await Promise.all(names.map((name) => caches.delete(name)));
  } catch {
    // A browser that refuses its storage has no record either.
  }
}
