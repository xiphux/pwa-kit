import type { SubscriptionJson } from '../../shared/subscription.js';
import { encryptPayload, MAX_PAYLOAD_BYTES } from './encrypt.js';
import { parseRetryAfter } from './retry.js';
import {
  checkExtraHosts,
  type EndpointPolicy,
  parseSubscription,
} from './subscription.js';
import { createVapid, type VapidKeys } from './vapid.js';

const DEFAULT_TIMEOUT_MS = 10_000;
/** Outlasts the hours that a phone can be out of reach, but not a night. */
const DEFAULT_TTL_SECONDS = 4 * 60 * 60;
/** Far more than a push service says. */
const MAX_BODY_BYTES = 16 * 1024;
const MAX_DETAIL_LENGTH = 200;
/** Shorter parts of an endpoint are words, such as 'fcm' and 'send'. */
const MIN_SECRET_LENGTH = 12;

export interface PushSenderOptions extends EndpointPolicy {
  /** `subject` is a mailto: or https: URL where push services can reach you. */
  vapid: VapidKeys & { subject: string };
  /** For the whole request. Default: 10 s. */
  timeoutMs?: number;
  /** For tests and proxies. */
  fetch?: typeof globalThis.fetch;
  /** Epoch ms. */
  now?: () => number;
}

export interface SendOptions {
  /** How long the push service keeps it for an unreachable device. Default: 4 hours. */
  ttlSeconds?: number;
  /** Default: 'high'. Below it, Apple can hold a message for an idle phone. */
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
}

export type SendResult =
  | { outcome: 'sent'; status: number }
  /** The subscription is dead. Delete it. */
  | { outcome: 'gone'; status: number }
  /** Trying again can help. See retryDelayMs(). */
  | {
      outcome: 'retry';
      status?: number;
      retryAfterMs?: number;
      detail: string;
    }
  /** Trying again cannot help. The subscription may still be good. */
  | { outcome: 'rejected'; status?: number; detail: string };

export interface PushSender {
  readonly publicKey: string;
  /** One attempt. Never rejects. */
  send(
    subscription: SubscriptionJson,
    payload: string,
    options?: SendOptions,
  ): Promise<SendResult>;
}

/** Throws if the VAPID keys are not a pair, or the subject or a host is malformed. */
export function createPushSender({
  vapid,
  extraHosts,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetch = globalThis.fetch,
  now = Date.now,
}: PushSenderOptions): PushSender {
  const authorize = createVapid(vapid, now);
  checkExtraHosts(extraHosts);

  return {
    publicKey: vapid.publicKey,

    async send(
      given,
      payload,
      { ttlSeconds = DEFAULT_TTL_SECONDS, urgency = 'high' } = {},
    ) {
      const parsed = parseSubscription(given, { extraHosts });
      if (!parsed.ok) return { outcome: 'rejected', detail: parsed.reason };
      // JSON.stringify(undefined) is not a string, whatever its type says.
      if (typeof payload !== 'string') {
        return { outcome: 'rejected', detail: 'payload-not-a-string' };
      }
      if (Buffer.byteLength(payload) > MAX_PAYLOAD_BYTES) {
        return { outcome: 'rejected', detail: 'payload-too-large' };
      }
      const { subscription } = parsed;
      const clean = (text: string) => cleanDetail(text, subscription.endpoint);
      try {
        const response = await fetch(subscription.endpoint, {
          method: 'POST',
          headers: {
            Authorization: authorize(new URL(subscription.endpoint)),
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            TTL: String(ttlSeconds),
            Urgency: urgency,
          },
          body: encryptPayload(payload, subscription),
          // A redirect could lead past the endpoint check.
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
        return await readResult(response, now(), clean);
      } catch (error) {
        return { outcome: 'retry', detail: clean(describe(error)) };
      }
    },
  };
}

async function readResult(
  response: Response,
  now: number,
  clean: (text: string) => string,
): Promise<SendResult> {
  const { status } = response;
  const body = await readBody(response);
  if (response.ok || status === 404 || status === 410) {
    return { outcome: response.ok ? 'sent' : 'gone', status };
  }
  const detail = clean(body);
  if (status === 408 || status === 429 || status >= 500) {
    const retryAfterMs = parseRetryAfter(
      response.headers.get('Retry-After'),
      now,
    );
    return { outcome: 'retry', status, retryAfterMs, detail };
  }
  return { outcome: 'rejected', status, detail };
}

/**
 * Read a body to its end, or as far as it came if it breaks off or is too long.
 *
 * Cancelling one costs the connection on HTTP/1.1. On HTTP/2 it resets the
 * stream, and a server that counts resets closes the connection under the other
 * sends, which then look failed although they arrived.
 */
async function readBody({ body }: Response): Promise<string> {
  const reader = body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    while (size <= MAX_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) return text;
      size += value.length;
      text += decoder.decode(value, { stream: true });
    }
    await reader.cancel();
  } catch {
    // The status has already decided the outcome.
  }
  return text;
}

/** fetch() reports "fetch failed", with what happened in the cause. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause instanceof Error ? error.cause.message : '';
  return cause || error.message;
}

/**
 * One short line for a log. The endpoint is a secret, and both services and
 * errors quote it, so its long parts are taken out. They hold the device's token.
 */
function cleanDetail(text: string, endpoint: string): string {
  const secrets = endpoint
    .replace(/^https:\/\/[^/]*/i, '')
    .split(/[/?&=]/)
    .filter((part) => part.length >= MIN_SECRET_LENGTH);
  return secrets
    .reduce((rest, secret) => rest.replaceAll(secret, '[endpoint]'), text)
    .replace(/\p{Cc}+/gu, ' ')
    .trim()
    .slice(0, MAX_DETAIL_LENGTH);
}
