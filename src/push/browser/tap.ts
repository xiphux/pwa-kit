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

const listeners = new Set<(url: string) => void>();
const opened = new Set<string>();
/**
 * A claimed tap that came while nobody listened, as when an app replaces its
 * launch screen. The worker's record is gone by then, so it waits here.
 */
let kept: { tap: Tap; at: number } | null = null;

/**
 * Call `open` with the same-origin path of a tapped notification, including a
 * tap that launched the app. Not called for the address that is already open.
 * Returns a function that stops listening.
 *
 * A tap arrives as a message, which is lost if the page is still loading, and
 * as a record that the worker keeps. The record is claimed after a message too,
 * or it would take a later page load somewhere unexpected.
 */
export function onNotificationTap(open: (url: string) => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }
  const workers = navigator.serviceWorker;
  // Its own function, so that listening twice with the same `open` works.
  const listener = (url: string) => open(url);

  function onMessage({ data }: MessageEvent<unknown>) {
    if (messageType(data) !== TAP || !isTap(data)) return;
    deliver(data);
    claim(workers).catch(() => {});
  }

  listeners.add(listener);
  workers.addEventListener('message', onMessage);
  if (kept && Date.now() - kept.at < KEEP_MS) deliver(kept.tap);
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
  if (isTap(tap)) deliver(tap);
}

/** Open a tap, once however often it arrives. */
function deliver(tap: Tap): void {
  if (opened.has(tap.id)) return;
  if (listeners.size === 0) {
    kept = { tap, at: Date.now() };
    return;
  }
  opened.add(tap.id);
  const target = new URL(tap.url, location.origin);
  if (target.origin !== location.origin || target.href === location.href) {
    return;
  }
  for (const listener of [...listeners]) listener(tap.url);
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
