# Design

Status: implemented, not released. Nothing has run on a real iPhone yet: see [Testing](#testing).

pwa-kit holds the parts of an installed web app that are easy to get wrong: web push and noticing app updates. Apps call it. It has no runtime dependencies and knows no framework. It is ESM only.

**Out of scope:** user interface, notification wording, routes, storage, sessions, offline caching, icon badges, and everything that is not push or updates.

## Entry points

| Import | Runs in | Holds |
| --- | --- | --- |
| `@xiphux/pwa-kit/push/browser` | page | support, subscribe, repair, unsubscribe, receiving a tap |
| `@xiphux/pwa-kit/push/worker` | service worker | showing notifications, taps, resubscribing |
| `@xiphux/pwa-kit/push/server` | Node 24 or later | VAPID, encryption, sending, subscription checks |
| `@xiphux/pwa-kit/update` | page | when to check, and two ways to detect a new version |
| `@xiphux/pwa-kit/update/worker` | service worker | the worker's half of the update prompt |

The prompt in `/update` is a handshake between page and worker, and with only one half in the library the other would be copied into each app and drift.

There is no root export, so a page cannot pull in `node:crypto` by mistake.

## `/push/browser`

```ts
export type PushSupport = 'supported' | 'install-first' | 'unsupported';

/** 'install-first': an iPhone or iPad browser tab, where push needs the Home Screen app. */
export function pushSupport(): PushSupport;

/** What the app stores. The same shape as PushSubscription.toJSON(). */
export interface SubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** The app's side of a subscription, which page and worker both need. */
export interface SubscriptionStore {
  /** The server's VAPID public key, base64url, or null if push is not configured. */
  publicKey: () => Promise<string | null>;
  /**
   * Store the subscription. Must be an upsert by endpoint, and reject on failure.
   * `replaces` is the endpoint this one supersedes, whose row can be deleted.
   */
  save: (subscription: SubscriptionJson, context: { replaces?: string }) => Promise<void>;
}

export interface PushClientOptions extends SubscriptionStore {
  /** Delete the stored subscription. */
  remove: (endpoint: string) => Promise<void>;
  /** Default: navigator.serviceWorker.ready, given up on after 10 s. */
  registration?: () => Promise<ServiceWorkerRegistration | undefined>;
}

export type SubscribeFailure =
  | 'unsupported'
  | 'denied' // blocked; only the browser's settings can change it
  | 'dismissed' // the prompt was closed without an answer
  | 'not-configured' // publicKey() gave null
  | 'no-worker'
  | 'refused' // the browser or its push service refused, or took over 30 s
  | 'not-saved'; // publicKey() or save() failed, or took over 10 s

export type SubscribeResult = { ok: true } | { ok: false; reason: SubscribeFailure; error?: unknown };

export type RepairResult = SubscribeResult | { ok: false; reason: 'not-wanted' | 'no-permission' };

export interface PushStatus {
  support: PushSupport;
  permission: NotificationPermission;
  /** Subscribed with the key that the server uses now. */
  subscribed: boolean;
}

export interface PushClient {
  /** Call directly from a click handler. Asks for permission if needed. */
  subscribe(): Promise<SubscribeResult>;
  /** Call on each page load while signed in. Never prompts, never rejects. */
  repair(wanted: boolean): Promise<RepairResult>;
  /**
   * Tells the server first. The browser's subscription goes even if that fails.
   * `removedFromServer` is also false if the browser did not say what it has.
   */
  unsubscribe(): Promise<{ removedFromServer: boolean }>;
  /** For a settings page. Never prompts, and waits for a repair in progress. */
  status(): Promise<PushStatus>;
}

export function createPushClient(options: PushClientOptions): PushClient;

/**
 * Call `open` with the same-origin path of a tapped notification, including a tap
 * that launched the app. Not called for the address that is already open.
 * Returns a function that stops listening.
 */
export function onNotificationTap(open: (url: string) => void): () => void;

/** Drop a tap that nobody has claimed. Call at sign-out. */
export function forgetNotificationTap(): Promise<void>;
```

Rules:

- **`subscribe()` asks for permission before its first `await`.** iOS shows the prompt only during a user gesture, and fetching the key first can use the gesture up.
- **A subscription made with another VAPID key is replaced**, in `subscribe()` as well as in `repair()`. Such a subscription looks fine and can never receive anything. If the browser hides the key, it is assumed to match.
- **`repair(true)`** creates a missing subscription, replaces one with an old key, and saves a good one again. The last step restores a row that the server lost, and links it to a new session after signing in again.
- **`wanted` is the app's own record** that notifications are on. The library cannot infer it: a lost subscription and one turned off on purpose look the same.
- **Calls on one client run one after another**, so a repair at page load cannot undo a click in the settings. `status()` takes its turn too, and so shows the result of the repair.
- **Nothing that hangs holds up the queue.** The app's callbacks and the browser get 10 s, subscribing 30 s, and an open permission prompt is not in the queue at all.
- **If `publicKey()` fails, `status()` reports what the browser has.** Being offline is no reason to show notifications as off.
- **Support is decided by features first.** Only if the push APIs are missing does it look for iOS, including an iPad that identifies as a Mac (`MacIntel` with touch).

## `/push/worker`

```ts
export interface NotificationContent {
  title: string;
  /** Same-origin path that a tap opens. Without one, a tap only brings the app forward. */
  url?: string;
  /** `data` is an object, because `url` is stored in it too. */
  options?: Omit<NotificationOptions, 'data'> & {
    renotify?: boolean;
    data?: Record<string, unknown>;
  };
}

export interface PushWorkerOptions {
  /** Shown if a message cannot be read, or `notification` fails or takes over 3 s. */
  fallback: NotificationContent;
  /** Merged under every notification's options, for example the icon. */
  defaults?: NotificationContent['options'];
  /**
   * What to show for a message. Default: read it as a PushMessage.
   * 'handled' says that an open window has already told the user.
   */
  notification?: (
    payload: unknown,
    context: { windows: readonly WindowClient[] },
  ) => NotificationContent | 'handled' | Promise<NotificationContent | 'handled'>;
  /** Where a tap goes. Default: the `url` the notification was shown with. */
  tapUrl?: (notification: Notification) => string | null;
  /** Runs inside the event's waitUntil, for example to update an icon badge. */
  onTrayChange?: (change: 'shown' | 'removed') => void | Promise<void>;
  /** Lets the worker replace a lost subscription without waiting for the page. */
  resubscribe?: SubscriptionStore;
}

/** Adds the listeners. Call once, while the worker's script first runs. */
export function installPush(scope: ServiceWorkerGlobalScope, options: PushWorkerOptions): void;
```

### Every push shows something

WebKit counts a push event that ends without a notification, and [removes the subscription after three](https://webkit.googlesource.com/WebKit/+/108ccb442e40e9705d212e74c1f213e3b5a0ea05). Apple's [documentation](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) states the rule without an exception for an app that is open, and WebKit's current source shows none on that path. Chrome does allow it while a window is visible.

So:

- An unreadable message shows `fallback`. So does a `notification` callback that throws or hangs. If the browser refuses the options, as it does `renotify` without a tag, the fallback's title is shown alone.
- After `'handled'`, unless the subscription's endpoint is known not to be Apple's, the worker shows the fallback's title with `silent: true` and closes it at once. `onTrayChange` is not called for it. Elsewhere it shows nothing. The endpoint is a better test than the user agent, since it names the service that enforces the rule.

Whether the show-and-close is visible on an iPhone, and whether it satisfies WebKit, needs a real device. If it does not work, the notification stays up.

### Taps

On iOS, tapping a notification when the app is not running launches the app at its `start_url` first, and sends `notificationclick` to the worker afterwards. The worker finds a window, but a message to it is lost if the page is not listening yet. `openWindow(path)` does not help, since iOS can ignore the path. Therefore:

1. The worker starts writing `{ v: 1, id, url, at }` to Cache Storage, without awaiting it, because an extra `await` can cost the user activation that `openWindow` needs.
2. It posts the tap to the first window within its scope, and focuses that window after posting. With no window it calls `openWindow(url)`.
3. `onNotificationTap` listens, then asks the worker for the record. The worker finishes any write in progress, deletes the record and returns it. After a live message the page claims the record too, so that it cannot fire on a later load.
4. Both routes carry the tap's `id`, and the page opens each once.
5. A record claimed while nobody listens any more, as when an app replaces its launch screen, waits in the page for the next listener. The worker may have to start first, so the page waits 10 s for its answer.

A record expires after five minutes, and one from the future counts as expired. A URL is resolved against the worker's origin and refused unless the origin is the same, which also excludes `javascript:`. A tap without a usable URL brings the app forward where it is, or opens its scope if it is not running.

### Lost subscriptions

`pushsubscriptionchange` is an early repair, not a reliable one. By [MDN's data](https://github.com/mdn/browser-compat-data/blob/main/api/ServiceWorkerGlobalScope.json), iOS does not fire it, and Firefox fires it without the old or new subscription. The worker uses the event's new subscription if there is one, otherwise it subscribes with the old one's key, otherwise with `resubscribe.publicKey()`. It then calls `save`. Without `resubscribe` it still renews what it can, and the page's `repair()` tells the server. `repair()` is the mechanism that has to work.

## `/push/server`

```ts
export interface VapidKeys {
  publicKey: string; // 65-byte uncompressed P-256 point, base64url
  privateKey: string; // 32 bytes, base64url
}
export function generateVapidKeys(): VapidKeys;

export interface EndpointPolicy {
  /** Push services to accept beyond the built-in ones: 'push.example.org' or '*.example.org'. */
  extraHosts?: readonly string[];
}

export type ParsedSubscription =
  | { ok: true; subscription: SubscriptionJson }
  | { ok: false; reason: 'malformed' | 'unknown-push-service' | 'bad-keys' };

/** Check what a browser posted, before storing it. Returns only the known fields. */
export function parseSubscription(value: unknown, policy?: EndpointPolicy): ParsedSubscription;

export interface PushSenderOptions extends EndpointPolicy {
  vapid: VapidKeys & { subject: string }; // a mailto: or https: URL
  timeoutMs?: number; // default 10 000
  fetch?: typeof globalThis.fetch; // for tests and proxies
  now?: () => number;
}

export interface SendOptions {
  /** How long the push service keeps it for an unreachable device. Default: 4 hours. */
  ttlSeconds?: number;
  /** Default 'high'. */
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
}

export type SendResult =
  | { outcome: 'sent'; status: number }
  /** 404 or 410: delete the subscription. */
  | { outcome: 'gone'; status: number }
  /** Network error, timeout, 408, 429 or 5xx: trying again can help. */
  | { outcome: 'retry'; status?: number; retryAfterMs?: number; detail: string }
  /** Any other answer, a payload too large, or an endpoint or key that fails the checks. */
  | { outcome: 'rejected'; status?: number; detail: string };

export interface PushSender {
  readonly publicKey: string;
  /** One attempt. Never rejects. */
  send(subscription: SubscriptionJson, payload: string, options?: SendOptions): Promise<SendResult>;
}

/** Throws if the keys are malformed or not a pair, or the subject is not a URL of those kinds. */
export function createPushSender(options: PushSenderOptions): PushSender;

/** 3993: what fits a 4096-byte record after its header, tag and delimiter. */
export const MAX_PAYLOAD_BYTES: number;

/** When to try again: 1 min after the first failure, doubling to 1 h, or later if retryAfterMs says so. */
export function retryDelayMs(failures: number, retryAfterMs?: number): number;
```

- **The library sends once and the app retries.** A retry that matters has to survive a restart, know whether the message is still true, and remember who already has it. All three live in the app's storage. The library says whether a retry can help, and when.
- **`gone` is reported, not acted on,** since the library has no storage.
- **401 and 403 are `rejected`, never `gone`.** They usually mean that the VAPID configuration is wrong, and deleting on them would wipe every subscription.
- **High urgency and four hours are the defaults.** At normal urgency Apple holds a message for an idle phone, in practice for hours. A short TTL then drops it, and a day's TTL replays yesterday's messages in the morning.
- **The VAPID token is cached per push service.** It is valid for 12 hours and used for 11. Apple asks for a new one at most once an hour, and refuses one that is valid for more than a day.
- **The timeout covers the whole request**, and response bodies are always consumed or cancelled, so that sockets are not leaked.

## Message and subscription formats

The server sends any string, and the worker's `notification` callback receives the parsed JSON, or the text if it is not JSON. An app with a format of its own keeps it. The default is:

```ts
/** Exported, as a type, by /push/server and /push/worker. */
export interface PushMessage {
  title: string;
  body?: string;
  /** Replaces a notification with the same tag. */
  tag?: string;
  /** Same-origin path to open. */
  url?: string;
}
```

Fields are only ever added and unknown ones are ignored, because **a device's worker can be older than the server**. That also governs what page and worker say to each other. In every update a new page meets an old worker, and the reverse. Message names and the tap record are therefore a contract: changing one is a breaking release, and both versions are understood for a major version.

| Message | Direction | Answer |
| --- | --- | --- |
| `{ type: 'SKIP_WAITING' }` | page to waiting worker | none |
| `{ type: 'GET_BUILD' }` with a port | page to worker | the build, a string |
| `{ type: 'pwa-kit:tap', id, url }` | worker to page | none |
| `{ type: 'pwa-kit:claim-tap' }` with a port | page to worker | `{ id, url }` or `null` |

The first two keep the names that Workbox and Glyphstream already use, so a page from before adoption can still activate a worker from after it.

On the wire, a message is one `aes128gcm` record (RFC 8188, 8291), with a VAPID header (RFC 8292). Stored subscriptions and VAPID keys have the same form as with the `web-push` package, so neither needs migrating.

[Declarative Web Push](https://webkit.org/blog/16535/meet-declarative-web-push/) is left out for now. It would remove the iOS penalty and the cold launch problem, but a tap then makes the browser navigate by itself, which reloads an open app. A `PushMessage` has all that its format needs, so the sender could add it later without changing an app's messages.

## `/update`

"When" and "how" are separate, so that an app can bring its own detection.

```ts
export interface WatchOptions {
  /** Also check this often while visible. Default: one hour. null: only when shown again. */
  everyMs?: number | null;
}

/**
 * Run `check` when the page becomes visible, when it is restored from the back/forward
 * cache, and on the interval. Returns a function that stops it.
 */
export function watchForUpdates(check: () => unknown, options?: WatchOptions): () => void;

/** Detection 1: a service worker that waits. */
export interface WorkerUpdateOptions {
  /** This page's build, compared with what the waiting worker answers. */
  build: string;
  /** A newer build is ready. Offer it, or call activate(). */
  onUpdate: () => void;
  registration?: RegistrationOptions;
  onError?: (error: unknown) => void;
}
export interface WorkerUpdates {
  /** Ask the browser to look for a new worker. Rejects if it cannot, as when offline. */
  check(): Promise<void>;
  /** Activate the waiting worker, then reload the page. */
  activate(): void;
}
export function registerWorker(url: string | URL, options: WorkerUpdateOptions): WorkerUpdates;

/** The build a worker reports, or null if it does not answer in 1.5 s. */
export function askWorkerBuild(worker: ServiceWorker): Promise<string | null>;

/** Detection 2: the entry page names another module script than the one running. */
export function scriptCheck(options?: { page?: string }): () => Promise<boolean>;
```

`/update/worker`:

```ts
/** Answers the page's messages. Never calls skipWaiting() by itself. */
export function installUpdates(scope: ServiceWorkerGlobalScope, options: { build: string }): void;
```

Ask the user, with a service worker:

```ts
const updates = registerWorker('/service-worker.js', { build: BUILD, onUpdate: showBanner });
watchForUpdates(updates.check);
// The banner's button: updates.activate()
```

Reload without asking, with no worker involved:

```ts
const changed = scriptCheck();
watchForUpdates(async () => { if (await changed()) location.reload(); }, { everyMs: null });
```

An app that reloads by itself should pass `everyMs: null`. The moment it is shown again is a safe time to reload, and the middle of typing is not. An app whose worker is registered by a build plugin uses `watchForUpdates(() => registration.update())` alone.

Rules:

- **Both events are needed.** iOS keeps an installed app in memory, so it navigates rarely and the browser's own check almost never runs. A short absence fires `visibilitychange`; a long one can fire only a persisted `pageshow`.
- **One check at a time, for 30 s at most.** A request that hangs on resume would otherwise stop every later check. A failed check is ignored, and the next event tries again.
- **The worker must differ in bytes between releases.** Browsers compare the script, and a worker that is identical is no update. `build` has to be written into the worker by the bundler, and `installUpdates` stores it on `scope` so that a minifier keeps it.
- **No prompt for the build that is already running.** A cold launch loads the new page before the new worker is installed. If the worker does not answer, the page prompts: a needless prompt is better than a lost one.
- **A worker that was already waiting is offered only after a look for a newer one.** The page can be newer than it, and accepting would reload for the build that is running.
- **A failed registration is tried again** by the next `check()`.
- **Reload on a takeover only after `onUpdate` ran in this page**, whichever tab activated the worker. A first install must not reload the page. Neither must a page that is already on that build.
- **`activate()` reloads at once if nothing is waiting**, so that the button always does something. If the worker has not taken over after 3 s, it reloads anyway, but only after the user has interacted with the page. Otherwise an app that calls `activate()` from `onUpdate` would reload forever with a worker that ignores the message.
- **`scriptCheck` parses the page with `DOMParser`**, compares path names, respects `<base>`, bypasses the HTTP cache and gives up after 10 s. Any answer but a good page with a module script means "no update". The running script is read when the check is created.

## What the app supplies

| Area | The app's part |
| --- | --- |
| Storage | One row per endpoint. Delete it on `gone` and on `remove`. An endpoint that arrives under another account replaces the old row. |
| Sessions | Tie the row to the session that saved it, and delete them together. Otherwise a signed-out device goes on receiving. `repair()` restores it at the next sign-in. |
| Routes | Public key, save and remove, each behind the app's authentication, rate limits and CSRF protection. |
| Secrets | Where the VAPID private key lives. |
| Sending | To whom, when, how many at a time, and retries. |
| Wording and UI | Notification text, settings, update banner. |
| Build | A `build` string in page and worker, and a worker bundled with its imports. |

## Security

**Endpoints.** A subscription is a URL that a client chooses and the server later posts to. That makes it a way to reach internal services (SSRF). Two defenses were on the table:

- *Refuse private addresses* accepts any public host, but it has to hold at the time of sending: the name can resolve to something else by then. It needs a custom DNS lookup for each connection.
- *Accept only known push services* needs no DNS and is easy to test. It has to be extended when a browser brings a new service.

The design takes the second: `fcm.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com` and `*.notify.windows.com`, and whatever the operator adds with `extraHosts`. The endpoint must also use `https:`, have no port, user name or password, and be at most 1024 characters. The check runs when a subscription is parsed and again on each send, which covers rows stored earlier. Redirects are not followed.

`extraHosts` is for operators and must never come from a client. An entry for an internal host is honored.

**Subscription keys.** `p256dh` must be a valid point on P-256 and `auth` 16 bytes.

**VAPID keys.** `createPushSender` derives the public key and compares, so a mismatched pair fails at the start and not at each push. So does a key with padding, quotes or a line break, which a browser would refuse. Errors name the field and never the value. `generateVapidKeys` exports through JWK, which pads the private key: `ECDH.getPrivateKey()` drops leading zeros, which 1 key in 256 has. Replacing the pair invalidates every subscription, and devices recover as their pages run `repair()`.

**Results.** `detail` can hold up to 200 characters from the push service, with control characters removed, and with the long parts of the endpoint's path and query taken out. An endpoint is a secret that lets its holder send to a device once they also have the VAPID key, so log its host only.

**Payloads.** The push service cannot read them, but the lock screen shows them. Whether to include content is the app's decision.

**Taps.** Same-origin only, as above. The record is per browser and not per account, hence `forgetNotificationTap()` at sign-out.

## Where each behavior comes from

[Glyphstream](https://github.com/xiphux/glyphstream) commits are linked by hash. "Here" marks what Glyphstream does not do, with the reason.

| Behavior | From | Why |
| --- | --- | --- |
| Check again when shown | Glyphstream `283b8ddd` | An installed iOS app otherwise notices an update only after a force-quit |
| Build in the worker, no `skipWaiting()` on install | `58a61dfd` | Identical bytes, or a worker that activates itself, both suppress the prompt |
| Compare builds before prompting | Glyphstream | Every first launch after a release prompted for the running build |
| `everyMs: null`, script comparison | Here | For apps without a caching worker |
| Time limit on a check | Here | One hung request must not end all checking |
| Repair at page load, replace a changed key | `28dc81bc` | iOS and push services drop subscriptions without a word |
| Replace a changed key in `subscribe()` | `3e2b7b92`, moved | The commit verifies afterwards in the UI; fixing it at the source needs no second look |
| `replaces` on save | Here | The old row would otherwise stay after a key change |
| `pushsubscriptionchange` | Here | Repairs before the next visit, where the browser supports it |
| Recorded tap | `3c58727e` | Cold launch on iOS |
| Tap ids | Here | Message and record can both arrive |
| iPad as Mac | Here | iPads identify as Macs by default, and were told that push is unsupported |
| Known push services only | Here, instead of `08f4c5fc` | See Security |
| Timeout | `26675a71` | A silent push service would leak sockets |
| High urgency, 4 h TTL | `1a6b704f` | Idle iPhones |
| Row tied to the session | `903acc22`, as guidance | Signed-out devices kept receiving |
| Encryption on `node:crypto` | Here, instead of `web-push` | About 100 lines, covered by the RFC's test vector, for no dependencies |
| Something shown for every push | Here | WebKit's limit of three |
| Update prompt without `workbox-window` | Here | No dependencies; Glyphstream's rules for it are kept |

## Packaging and releases

- ESM and type declarations, compiled by `tsc`, one file per module. Node does not strip types in `node_modules`, so no TypeScript source is an entry point.
- Each environment has its own `tsconfig`: DOM, WebWorker or Node. Code that uses a global from another one does not compile. An import from another environment therefore fails too, unless what it reaches uses no such global and would run anywhere. The worker declarations expect the consumer to have the `WebWorker` lib.
- `files` lists `dist` only. CI packs the package, runs publint and attw on the tarball, and imports every entry point from it.
- Before 1.0.0, a minor version may break. 1.0.0 follows once Glyphstream has run on it and the iPhone list below is done.

A `v*` tag starts `release.yml`: the full CI, then a check that the commit is on `main` and that the changelog has the version, then `npm pack` **once**. The publish job downloads that tarball and sends it to npmjs.com by [trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm token exists. It [stages](https://docs.npmjs.com/staged-publishing) the version, which goes live when the owner approves it with a second factor.

**GitHub Packages, later.** npm maps a whole scope to one registry. A project that maps `@xiphux` to GitHub Packages therefore cannot take this package from npmjs.com. To leave room for it, `package.json` names no registry and the name matches the repository. Adding it is then one job with `packages: write` that publishes the same tarball with `--registry https://npm.pkg.github.com`. It is not set up until a project needs it.

## Cost

The page waits for none of this: registration, repair, update checks and the tap record all run in the background. What a user does wait for:

| Step | Target | How |
| --- | --- | --- |
| Tap to the right page, app running | 1 s | The message is posted before the window is focused, with no network |
| Push to notification | 1 s after delivery | No network in the library; the callback has 3 s before the fallback |
| Update button to reload | 2 s | Local messages only |
| `status()` for a settings page | 1 s | One request, for the public key |

The limits of 30, 10, 3 and 1.5 s are for failures. The browser tests measure the first and third row. CI also reports each entry point's size, with a budget of 3 KB compressed for each page and worker entry.

## Testing

| What | How |
| --- | --- |
| Encryption | RFC 8291's example, byte for byte. Then random keys, decrypted by a separate implementation in the tests |
| VAPID | Signature and claims verified with the public key; token reuse and expiry on a fake clock |
| Sending | A local push service behind an injected `fetch`: every status class, `Retry-After`, redirect, timeout, closed connection, payloads at and over the limit |
| Endpoint checks | Look-alike hosts, suffixes, ports, credentials, IP addresses, trailing dots, upper case |
| Page and worker logic | Vitest with fakes for the browser APIs, one test for each rule above |
| Real update lifecycle | Playwright: two builds served in turn, prompt, dismiss, activate, two tabs, first install, same build |
| Real push event | Chromium through DevTools' `ServiceWorker.deliverPushMessage`. Taps by dispatching `notificationclick` in the worker, with and without a listening page |
| Mixed versions | The unit tests spell out each message in the table above, so that changing one fails. From the first release on, also the last released worker with the new page, and the reverse |
| The package | The packed tarball: publint, attw, and an import of each entry |
| The lint rules | Biome on planted mistakes, since nursery rules can change in any release |

### What only a real iPhone can confirm

Before 1.0.0, on an installed Home Screen app, with the iOS version noted here:

1. Ten pushes in a row answered with `'handled'` while the app is open: the subscription survives, and whether the show-and-close is visible.
2. A tap opens the right page with the app in front, in the background, and after a force-quit.
3. A tap long after the notification arrived, when iOS has evicted the app.
4. An update is noticed on return after a minute, and after several hours.
5. Activating the update reloads once, onto the new build.
6. The permission prompt appears from `subscribe()`.
7. After deleting and re-adding the app, `repair()` does not prompt, and `status()` shows what is missing.
8. After a VAPID key change, opening the app restores pushes.
9. A push to a phone that has been idle for an hour arrives promptly.
10. An iPad in a browser tab gets `'install-first'`.

`tests/device/server.ts` serves a page for this list. It says how to run it, and is not published.

## Adopting it in Glyphstream

**Deleted**

- `src/lib/sw/pending-navigation.ts`, `register.ts`, `ask-build.ts` and `update-prompt.ts`, with their tests.
- Most of `src/lib/push-subscribe.ts`: everything but the calls to its own API.
- The encryption and sending in `src/lib/server/push/web-push.ts`, and the address check in the subscribe route.
- `web-push`, `@types/web-push` and `workbox-window`.
- The resume listeners, interval and pending tap code for updates and taps in the root layout.

**Kept**

- `arbiter.ts` and the question to each window, called from the `notification` callback. `silent` and `toast` become `'handled'`.
- `badge.ts`, called from `onTrayChange`. `asset-route.ts`, `notification-copy.ts`, `notification-ack.ts` and `notification-dismiss.ts`.
- `notify.ts`, presence, the table and its queries, the routes, `config.toml` and the VAPID keys. `UpdateBanner.svelte` and the settings page.
- The payload `NotifyPushPayload`. An installed worker that predates adoption ignores any other.
- The other `workbox-*` packages, for caching.

**Changes in behavior**

- On iPhones, a push while the app is open no longer counts toward WebKit's limit. Today both `silent` and `toast` end without a notification, so three of them can remove the subscription. That may explain some of the losses that `28dc81bc` repairs.
- Endpoints outside the known push services are refused, including stored ones. Count them before the change. A setting for `extraHosts` keeps self-hosted push services possible.
- iPads in a browser tab are told to install the app.

**For one release**, the page also answers the old worker's `query_active_conversation` and `navigate_to_conversation`, and claims with `CLAIM_PENDING_NAVIGATION`, because a page can run with an old worker until the user accepts the update. `tapUrl` also reads `data.conversationId`, for notifications that are already showing. Sign-out also deletes the old `glyphstream-pending-nav` cache.

**Order:** server, then page and worker together. The stored subscriptions and keys work with both versions, so each step can be rolled back.
