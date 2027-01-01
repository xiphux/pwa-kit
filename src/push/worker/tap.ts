import { TAP } from '../../shared/protocol.js';
import type { TapRecord } from './tap-record.js';

/**
 * Bring the app forward at a tapped notification's page.
 *
 * On iOS a tap can launch the app first and reach the worker after, so that a
 * window exists which is not listening yet. Hence the record beside the message.
 */
export async function openTap(
  scope: ServiceWorkerGlobalScope,
  taps: TapRecord,
  notification: Notification,
  tapUrl: (notification: Notification) => string | null = shownUrl,
): Promise<void> {
  const home = scope.registration.scope;
  const target = targetOf(notification, tapUrl, home);
  const tap = target && { id: crypto.randomUUID(), url: pathOf(target) };
  // Not awaited until the end: openWindow() needs the tap's user activation,
  // which another await in front of it can use up.
  const recorded = tap ? taps.write(tap) : undefined;
  try {
    const windows = await scope.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    const open = windows.find((window) => window.url.startsWith(home));
    if (!open) {
      await scope.clients.openWindow(target?.href ?? home);
      return;
    }
    // Before focus(), which makes the page visible: it should know by then that
    // it is about to show something else.
    if (tap) open.postMessage({ type: TAP, ...tap });
    await open.focus().catch(() => null);
  } finally {
    await recorded;
  }
}

function shownUrl({ data }: Notification): string | null {
  const url = (data as { url?: unknown } | null)?.url;
  return typeof url === 'string' ? url : null;
}

/** The URL to open, or null if there is none on the app's own origin. */
function targetOf(
  notification: Notification,
  tapUrl: (notification: Notification) => string | null,
  home: string,
): URL | null {
  try {
    const url = tapUrl(notification);
    if (!url) return null;
    const target = new URL(url, home);
    return target.origin === new URL(home).origin ? target : null;
  } catch {
    return null;
  }
}

const pathOf = ({ pathname, search, hash }: URL) => pathname + search + hash;
