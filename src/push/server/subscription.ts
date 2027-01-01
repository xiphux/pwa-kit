import { ECDH } from 'node:crypto';
import type { SubscriptionJson } from '../../shared/subscription.js';

const KNOWN_HOSTS = [
  'fcm.googleapis.com',
  // Chrome Beta, Dev and Canary, and Chromium.
  'jmt17.google.com',
  '*.push.apple.com',
  '*.push.services.mozilla.com',
  '*.notify.windows.com',
];
const MAX_ENDPOINT_LENGTH = 1024;

export interface EndpointPolicy {
  /**
   * Push services to accept beyond the built-in ones: 'push.example.org', or
   * '*.example.org' for any name under it. Never take these from a client.
   */
  extraHosts?: readonly string[];
}

export type ParsedSubscription =
  | { ok: true; subscription: SubscriptionJson }
  | {
      ok: false;
      reason: 'malformed' | 'unknown-push-service' | 'bad-keys';
    };

/**
 * Check what a browser posted, before storing it. Returns only the known fields.
 *
 * The server later posts to the endpoint, which the client chose, so only push
 * services are accepted. Anything else would let a client reach hosts that only
 * the server can.
 */
export function parseSubscription(
  value: unknown,
  { extraHosts = [] }: EndpointPolicy = {},
): ParsedSubscription {
  const { endpoint, keys } = (value ?? {}) as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown } | null;
  };
  const url = typeof endpoint === 'string' ? URL.parse(endpoint) : null;
  if (!url || typeof endpoint !== 'string') {
    return { ok: false, reason: 'malformed' };
  }
  if (
    endpoint.length > MAX_ENDPOINT_LENGTH ||
    !isPushService(url, [...KNOWN_HOSTS, ...extraHosts])
  ) {
    return { ok: false, reason: 'unknown-push-service' };
  }
  const p256dh = bytes(keys?.p256dh);
  const auth = bytes(keys?.auth);
  if (!isCurvePoint(p256dh) || auth.length !== 16) {
    return { ok: false, reason: 'bad-keys' };
  }
  return {
    ok: true,
    subscription: {
      endpoint,
      keys: {
        p256dh: p256dh.toString('base64url'),
        auth: auth.toString('base64url'),
      },
    },
  };
}

/** Throws if an entry is not a host name, such as a URL. */
export function checkExtraHosts(hosts: readonly string[] = []): void {
  for (const host of hosts) {
    if (!/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(host)) {
      throw new TypeError(`Not a host name in extraHosts: ${host}`);
    }
  }
}

function isPushService(url: URL, hosts: readonly string[]): boolean {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) {
    return false;
  }
  return hosts.some((entry) => {
    const host = entry.toLowerCase();
    return host.startsWith('*.')
      ? url.hostname.endsWith(host.slice(1))
      : url.hostname === host;
  });
}

function bytes(value: unknown): Buffer {
  return Buffer.from(typeof value === 'string' ? value : '', 'base64url');
}

function isCurvePoint(key: Buffer): boolean {
  if (key.length !== 65 || key[0] !== 4) return false;
  try {
    ECDH.convertKey(key, 'prime256v1');
    return true;
  } catch {
    return false;
  }
}
