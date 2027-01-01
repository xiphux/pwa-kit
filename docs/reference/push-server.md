# `@xiphux/pwa-kit/push/server`

Checking subscriptions and sending to them, in Node 24 or later. The [guide](../guide/push.md#7-send) shows how to use it.

## `generateVapidKeys`

```ts
function generateVapidKeys(): VapidKeys;
interface VapidKeys {
  publicKey: string; // a 65-byte uncompressed P-256 point, base64url
  privateKey: string; // 32 bytes, base64url
}
```

Makes the key pair that identifies your server to push services. Make it once: a new pair invalidates every subscription.

## `parseSubscription`

```ts
function parseSubscription(value: unknown, policy?: EndpointPolicy): ParsedSubscription;
type ParsedSubscription =
  | { ok: true; subscription: SubscriptionJson }
  | { ok: false; reason: 'malformed' | 'unknown-push-service' | 'bad-keys' };
```

Checks what a browser posted, before you store it. Returns only the known fields.

| `reason` | Meaning |
| --- | --- |
| `'malformed'` | There is no endpoint, or it is not a URL |
| `'unknown-push-service'` | The endpoint is not on a [known push service](#endpointpolicy), or not a plain `https:` URL of at most 1024 characters |
| `'bad-keys'` | `p256dh` is not a point on P-256, or `auth` is not 16 bytes |

### `EndpointPolicy`

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `extraHosts` | `readonly string[]` | none | Push services to accept beyond the built-in ones: `'push.example.org'`, or `'*.example.org'` for any name under it |

Built in are `fcm.googleapis.com`, `jmt17.google.com`, `*.push.apple.com`, `*.push.services.mozilla.com` and `*.notify.windows.com`, which cover Chrome and its pre-release versions, Edge, Firefox and Safari.

Never take `extraHosts` from a client. An entry for an internal host is honored.

## `createPushSender`

```ts
function createPushSender(options: PushSenderOptions): PushSender;
```

Throws if a VAPID key is malformed, the two are not a pair, the subject is not a `mailto:` or `https:` URL, or an extra host is not a host name. Create one and keep it, since it caches the tokens it signs.

### `PushSenderOptions`

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `vapid` | `VapidKeys & { subject: string }` | required | `subject` is a `mailto:` or `https:` URL where push services can reach you |
| `extraHosts` | `readonly string[]` | none | As in `EndpointPolicy`. Give both the same |
| `timeoutMs` | `number` | `10000` | For the whole request |
| `fetch` | `typeof fetch` | the global one | For tests and proxies |
| `now` | `() => number` | `Date.now` | For tests |

### `send`

```ts
send(subscription: SubscriptionJson, payload: string, options?: SendOptions): Promise<SendResult>;
```

Encrypts the payload and makes one attempt. Never rejects. Nothing limits how many run at once, so [limit them yourself](../guide/push.md#7-send) when you send to thousands. The sender's `publicKey` is the one to give to pages.

| `SendOptions` | Type | Default | What it does |
| --- | --- | --- | --- |
| `ttlSeconds` | `number` | `14400`, 4 hours | How long the push service keeps the message for a device it cannot reach |
| `urgency` | `'very-low' \| 'low' \| 'normal' \| 'high'` | `'high'` | Below `'high'`, Apple can hold a message for an idle phone for hours |

| `SendResult` | When | What to do |
| --- | --- | --- |
| `{ outcome: 'sent', status }` | The push service took it | Nothing |
| `{ outcome: 'gone', status }` | 404 or 410 | Delete the subscription |
| `{ outcome: 'retry', status?, retryAfterMs?, detail }` | Network error, timeout, 408, 429 or 5xx | Try again after `retryDelayMs()`, if it still matters |
| `{ outcome: 'rejected', status?, detail }` | Any other answer, or a payload or subscription that fails the checks | Look into it. The subscription may still be good |

`detail` is one short line for your log. The endpoint's secret parts are taken out of it.

## `retryDelayMs`

```ts
function retryDelayMs(failures: number, retryAfterMs?: number): number;
```

How long to wait before trying again: a minute after the first failure, doubling to an hour, or longer if the push service asked for it.

## `MAX_PAYLOAD_BYTES`

`3993`, the most UTF-8 bytes that `send()` takes. A longer payload is `rejected` with the detail `payload-too-large`.

## Shared types

[`SubscriptionJson`](push-browser.md#subscriptionjson) is the same as in `/push/browser`, and [`PushMessage`](push-worker.md#pushmessage) as in `/push/worker`.
