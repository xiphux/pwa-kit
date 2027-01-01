# `@xiphux/pwa-kit/push/browser`

Push in the page. The [guide](../guide/push.md) shows how the parts fit together.

## `pushSupport`

```ts
function pushSupport(): PushSupport;
type PushSupport = 'supported' | 'install-first' | 'unsupported';
```

Whether this browser can receive push. `'install-first'` is an iPhone or iPad browser tab, where push works only in an app added to the Home Screen.

## `createPushClient`

```ts
function createPushClient(options: PushClientOptions): PushClient;
```

The subscription of this browser. Create one and share it: calls on one client run one after another, so a repair at page load cannot undo a click in the settings.

### `PushClientOptions`

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `publicKey` | `() => Promise<string \| null>` | required | Gets the server's VAPID public key, or `null` if push is not configured |
| `save` | `(subscription: SubscriptionJson, context: { replaces?: string }) => Promise<void>` | required | Stores the subscription. Must be an upsert by endpoint, and reject on failure. `replaces` is an endpoint that this one supersedes, whose row can be deleted |
| `remove` | `(endpoint: string) => Promise<void>` | required | Deletes the stored subscription |
| `registration` | `() => Promise<ServiceWorkerRegistration \| undefined>` | `navigator.serviceWorker.ready` | The service worker to subscribe with. The default waits for one that your app registered, and registers none itself. A function of your own is also called by `unsubscribe()`, and by `status()` once permission is granted, so one that registers the worker does it there too |

Each has 10 seconds to answer. The first two make up `SubscriptionStore`, which the [worker](push-worker.md#pushworkeroptions) takes too.

### `subscribe`

```ts
subscribe(): Promise<SubscribeResult>;
type SubscribeResult = { ok: true } | { ok: false; reason: SubscribeFailure; error?: unknown };
```

Asks for permission if needed, subscribes and saves. Call it directly from a click handler, with nothing awaited before it. A subscription made with another VAPID key is replaced.

| `SubscribeFailure` | Meaning |
| --- | --- |
| `'unsupported'` | `pushSupport()` is not `'supported'` |
| `'denied'` | Notifications are blocked. Only the browser's settings can change that |
| `'dismissed'` | The prompt was closed without an answer |
| `'not-configured'` | `publicKey()` gave `null` |
| `'no-worker'` | No service worker was ready within 10 seconds, or none was registered |
| `'refused'` | The browser or its push service refused, or took over 30 seconds |
| `'not-saved'` | `publicKey()` or `save()` failed |

`error` is what was thrown, where something was.

### `repair`

```ts
repair(wanted: boolean): Promise<RepairResult>;
type RepairResult = SubscribeResult | { ok: false; reason: 'not-wanted' | 'no-permission' };
```

Restores a lost subscription, replaces one made with an old key, and saves a good one again. Call it on each page load while the user is signed in. `wanted` is your app's own record that notifications are on: a lost subscription and one turned off on purpose look the same to a browser.

It never prompts and never rejects.

### `unsubscribe`

```ts
unsubscribe(): Promise<{ removedFromServer: boolean }>;
```

Calls `remove()`, then ends the browser's subscription even if that failed. `removedFromServer` is `false` if `remove()` failed, or if the browser did not say what it has.

### `status`

```ts
status(): Promise<PushStatus>;
```

For a settings page. It never prompts, and waits for a repair in progress.

| `PushStatus` | Type | Meaning |
| --- | --- | --- |
| `support` | `PushSupport` | As `pushSupport()` |
| `permission` | `NotificationPermission` | `'default'` where push is not supported |
| `subscribed` | `boolean` | Subscribed with the key that the server uses now. If `publicKey()` fails, whether there is a subscription at all |

## `onNotificationTap`

```ts
function onNotificationTap(open: (url: string) => void, options?: NotificationTapOptions): () => void;
```

Calls `open` with the path of a tapped notification, including a tap that launched the app. The path is always on your own origin. Returns a function that stops listening.

| `NotificationTapOptions` | Type | Default | What it does |
| --- | --- | --- | --- |
| `includeCurrent` | `boolean` | `false` | Also calls `open` for a tap on the address that is already open, if the page was running and listening at the time. The tap that opened the page there is still left out |

## `forgetNotificationTap`

```ts
function forgetNotificationTap(): Promise<void>;
```

Drops a tap that nobody has opened yet. Call it at sign-out.

## `SubscriptionJson`

```ts
interface SubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string }; // base64url
}
```

What to store. The same shape as `PushSubscription.toJSON()`.
