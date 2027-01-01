/**
 * What a page and a service worker say to each other, and the tap record they
 * share. The two are often from different releases, so this is a contract:
 * see "Message and subscription formats" in docs/design.md before changing it.
 */

/** Page to waiting worker: take over now. */
export const SKIP_WAITING = 'SKIP_WAITING';
/** Page to worker, with a port: which build are you? Answered with a string. */
export const GET_BUILD = 'GET_BUILD';
/** Worker to page: a notification was tapped. Carries a Tap's fields. */
export const TAP = 'pwa-kit:tap';
/** Page to worker, with a port: take the recorded tap. Answered with a Tap or null. */
export const CLAIM_TAP = 'pwa-kit:claim-tap';

/**
 * The Cache Storage cache that holds the recorded tap. One for each worker,
 * named by its scope, because apps on the same origin share the storage.
 */
export const tapCache = (scope: string) => `pwa-kit-tap:${scope}`;

export interface Tap {
  id: string;
  /** Path, query and fragment on the app's own origin. */
  url: string;
}

export function isTap(value: unknown): value is Tap {
  const tap = value as Partial<Tap> | null | undefined;
  return typeof tap?.id === 'string' && typeof tap.url === 'string';
}

/** The `type` of a message, whatever was posted. */
export function messageType(data: unknown): unknown {
  return (data as { type?: unknown } | null | undefined)?.type;
}
