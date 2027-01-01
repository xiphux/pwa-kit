# Design

Why pwa-kit works the way it does. To use it, start with the [guides](../README.md#documentation).

**Out of scope:** user interface, notification wording, routes, storage, sessions, offline caching, icon badges, and everything that is not push or updates.

## Entry points

Each import runs in one place: a page, a service worker or Node. There is no root export, so a page cannot pull in `node:crypto` by mistake.

`/update/worker` is small, but the prompt is a handshake between page and worker. With only one half in the library, the other would be copied into each app and drift.

## Subscribing

- **`subscribe()` asks for permission before its first `await`.** iOS shows the prompt only during a user gesture, and fetching the key first can use the gesture up.
- **A subscription made with another VAPID key is replaced**, in `subscribe()` as well as in `repair()`. Such a subscription looks fine and can never receive anything. If the browser hides the key, it is assumed to match.
- **`repair(true)`** creates a missing subscription, replaces one with an old key, and saves a good one again. The last step restores a row that the server lost, and links it to a new session after signing in again.
- **`wanted` is the app's own record** that notifications are on. The library cannot infer it: a lost subscription and one turned off on purpose look the same.
- **Calls on one client run one after another**, so a repair at page load cannot undo a click in the settings. `status()` takes its turn too, and so shows the result of the repair.
- **Nothing that hangs holds up the queue.** The app's callbacks and the browser get 10 s, subscribing 30 s, and an open permission prompt is not in the queue at all.
- **If `publicKey()` fails, `status()` reports what the browser has.** Being offline is no reason to show notifications as off.
- **Support is decided by features first.** Only if the push APIs are missing does it look for iOS, including an iPad that identifies as a Mac (`MacIntel` with touch).

## The worker

### Every push shows something

WebKit counts a push event that ends without a notification, and [removes the subscription after three](https://webkit.googlesource.com/WebKit/+/108ccb442e40e9705d212e74c1f213e3b5a0ea05). Apple's [documentation](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) states the rule without an exception for an app that is open, and WebKit's current source shows none on that path. Chrome does allow it while a window is visible.

So:

- An unreadable message shows `fallback`. So does a `notification` callback that throws or hangs. If the browser refuses the options, as it does `renotify` without a tag, the fallback's title is shown alone.
- After a `handled` push, unless the subscription's endpoint is known not to be Apple's, the worker shows the notification with `silent: true` and closes it at once. It has a tag of its own, so that closing it does not take an unread notification with the app's tag along. `onTrayChange` is not called for it. Elsewhere it shows nothing. The endpoint is a better test than the user agent, since it names the service that enforces the rule.

On iOS 27.3.1 a subscription [survived ten such pushes in a row](../tests/device/README.md#results), but each showed its banner: closing it at once only keeps it out of Notification Center. That is why a `handled` answer has content, and not the fallback's.

### Taps

On iOS, tapping a notification when the app is not running launches the app at its `start_url` first, and sends `notificationclick` to the worker afterwards. The worker finds a window, but a message to it is lost if the page is not listening yet. `openWindow(path)` does not help, since iOS can ignore the path. Therefore:

1. The worker starts writing `{ v: 1, id, url, at }` to Cache Storage, in a cache named `pwa-kit-tap:` and its scope, without awaiting it, because an extra `await` can cost the user activation that `openWindow` needs.
2. It posts the tap to the first window within its scope, and focuses that window after posting. With no window it calls `openWindow(url)`.
3. `onNotificationTap` listens, then asks the worker for the record. The worker finishes any write in progress, deletes the record and returns it. After a live message the page claims the record too, so that it cannot fire on a later load.
4. Both routes carry the tap's `id`, and the page opens each once.
5. A record claimed while nobody listens any more, as when an app replaces its launch screen, waits in the page for the next listener. The worker may have to start first, so the page waits 10 s for its answer.

A record expires after five minutes, and one from the future counts as expired. A URL is resolved against the worker's scope and refused unless the origin is the same, which also excludes `javascript:`. A tap without a usable URL brings the app forward where it is, or opens its scope if it is not running.

### Lost subscriptions

`pushsubscriptionchange` is an early repair, not a reliable one. By [MDN's data](https://github.com/mdn/browser-compat-data/blob/main/api/ServiceWorkerGlobalScope.json), iOS does not fire it, and Firefox fires it without the old or new subscription. The worker uses the event's new subscription if there is one, otherwise it subscribes with the old one's key, otherwise with `resubscribe.publicKey()`. It then calls `save`. Without `resubscribe` it still renews what it can, and the page's `repair()` tells the server. `repair()` is the mechanism that has to work.

## Sending

- **The library sends once and the app retries.** A retry that matters has to survive a restart, know whether the message is still true, and remember who already has it. All three live in the app's storage. The library says whether a retry can help, and when.
- **`gone` is reported, not acted on,** since the library has no storage.
- **401 and 403 are `rejected`, never `gone`.** They usually mean that the VAPID configuration is wrong, and deleting on them would wipe every subscription.
- **High urgency and four hours are the defaults.** At normal urgency Apple holds a message for an idle phone, in practice for hours. A short TTL then drops it, and a day's TTL replays yesterday's messages in the morning.
- **The VAPID token is cached per push service.** It is valid for 12 hours and used for 11. Apple asks for a new one at most once an hour, and refuses one that is valid for more than a day.
- **Response bodies are read to the end**, up to 16 KB, and not cancelled. Cancelling costs the connection on HTTP/1.1. On HTTP/2, which Node 26 uses by default, it resets the stream, and a server that counts resets closes the connection. Other sends in flight then look failed although they arrived, and a retry would duplicate them.
- **The timeout covers the whole request**, the body included. If a body breaks off or does not end in time, the status still decides the outcome.

## Message and subscription formats

Fields are only ever added and unknown ones are ignored, because **a device's worker can be older than the server**. That also governs what page and worker say to each other. In every update a new page meets an old worker, and the reverse. Message names and the tap record are therefore a contract: changing one is a breaking release, and both versions are understood for a major version.

| Message | Direction | Answer |
| --- | --- | --- |
| `{ type: 'SKIP_WAITING' }` | page to waiting worker | none |
| `{ type: 'GET_BUILD' }` with a port | page to worker | the build, a string |
| `{ type: 'pwa-kit:tap', id, url }` | worker to page | none |
| `{ type: 'pwa-kit:claim-tap' }` with a port | page to worker | `{ id, url }` or `null` |

A notification that is already on the screen outlives an update, so its `data.url`, where the worker keeps the URL to open, is part of the contract too.

`SKIP_WAITING` is the name that Workbox uses, so a page that used `workbox-window` can still activate the first worker that uses pwa-kit.

On the wire, a message is one `aes128gcm` record (RFC 8188, 8291), with a VAPID header (RFC 8292). Stored subscriptions and VAPID keys have the same form as with the `web-push` package, so neither needs migrating.

[Declarative Web Push](https://webkit.org/blog/16535/meet-declarative-web-push/) is left out for now. It would remove the iOS penalty and the cold launch problem, but a tap then makes the browser navigate by itself, which reloads an open app. A `PushMessage` has all that its format needs, so the sender could add it later without changing an app's messages.

## Updates

"When" to check and "how" to detect a new version are separate, so that an app can bring its own detection.

- **Both events are needed.** iOS keeps an installed app in memory, so it navigates rarely and the browser's own check almost never runs. A short absence fires `visibilitychange`; a long one can fire only a persisted `pageshow`.
- **One check at a time, for 30 s at most.** A request that hangs on resume would otherwise stop every later check. A failed check is ignored, and the next event tries again.
- **The worker must differ in bytes between releases.** Browsers compare the script, and a worker that is identical is no update. `build` has to be written into the worker by the bundler, and `installUpdates` stores it on `scope` so that a minifier keeps it.
- **No prompt for the build that is already running.** A cold launch loads the new page before the new worker is installed. If the worker does not answer, the page prompts: a needless prompt is better than a lost one.
- **A worker that was already waiting is offered only after a look for a newer one.** The page can be newer than it, and accepting would reload for the build that is running.
- **A failed registration is tried again** by the next `check()`.
- **Reload on a takeover only after `onUpdate` ran in this page**, whichever tab activated the worker. A first install must not reload the page. Neither must a page that is already on that build.
- **`activate()` reloads at once if nothing is waiting**, so that the button always does something, also after the user stopped a reload in the browser's "Leave site?" dialog. If the worker has not taken over after 3 s, it reloads anyway, but only after the user has interacted with the page. Otherwise an app that calls `activate()` from `onUpdate` would reload forever with a worker that ignores the message.
- **`scriptCheck` parses the page with `DOMParser`**, compares path names, respects `<base>`, bypasses the HTTP cache and gives up after 10 s. Any answer but a good page with a module script means "no update". The running script is read when the check is created.

## Security

**Endpoints.** A subscription is a URL that a client chooses and the server later posts to. That makes it a way to reach internal services (SSRF). Two defenses were on the table:

- *Refuse private addresses* accepts any public host, but it has to hold at the time of sending: the name can resolve to something else by then. It needs a custom DNS lookup for each connection.
- *Accept only known push services* needs no DNS and is easy to test. It has to be extended when a browser brings a new service.

The design takes the second: `fcm.googleapis.com`, `jmt17.google.com`, `*.push.apple.com`, `*.push.services.mozilla.com` and `*.notify.windows.com`, and whatever the operator adds with `extraHosts`. `jmt17.google.com` is what [Chromium's source](https://chromium.googlesource.com/chromium/src/+/main/components/push_messaging/push_messaging_utils.cc) gives to every channel but stable. The endpoint must also use `https:`, have no port, user name or password, and be at most 1024 characters. The check runs when a subscription is parsed and again on each send, which covers rows stored earlier. Redirects are not followed.

`extraHosts` is for operators and must never come from a client. An entry for an internal host is honored.

**Subscription keys.** `p256dh` must be a valid point on P-256 and `auth` 16 bytes.

**VAPID keys.** `createPushSender` derives the public key and compares, so a mismatched pair fails at the start and not at each push. So does a key with padding, quotes or a line break, which a browser would refuse. Errors name the field and never the value. `generateVapidKeys` exports through JWK, which pads the private key: `ECDH.getPrivateKey()` drops leading zeros, which 1 key in 256 has. Replacing the pair invalidates every subscription, and devices recover as their pages run `repair()`.

**Results.** `detail` can hold up to 200 characters from the push service, with control characters removed, and with the long parts of the endpoint's path and query taken out. An endpoint is a secret that lets its holder send to a device once they also have the VAPID key, so log its host only.

**Payloads.** The push service cannot read them, but the lock screen shows them. Whether to include content is the app's decision.

**Taps.** Same-origin only, as above. Apps on one origin share its storage and see each other's windows, so the record and the windows are kept apart by the worker's scope. That only prevents mix-ups, as an origin is one security boundary. It cannot separate an app from one whose scope lies inside its own. The record is per browser and not per account, hence `forgetNotificationTap()` at sign-out.

## Cost

The page waits for none of this: registration, repair, update checks and the tap record all run in the background. What a user does wait for:

| Step | Target | How |
| --- | --- | --- |
| Tap to the right page, app running | 1 s | The message is posted before the window is focused, with no network |
| Push to notification | 1 s after delivery | No network in the library; the callback has 3 s before the fallback |
| Update button to reload | 2 s | Local messages only |
| `status()` for a settings page | 1 s | One request, for the public key |

The limits of 30, 10, 3 and 1.5 s are for failures. The browser tests measure the first three rows. CI also reports each entry point's size, with a budget of 3 KB compressed for each page and worker entry.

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
| Mixed versions | The unit tests spell out each message in the table above, so that changing one fails. Playwright runs taps and updates with the last released worker under the new page, and the reverse |
| The package | The packed tarball: publint, attw, and an import of each entry |
| The lint rules | Biome on planted mistakes, since nursery rules can change in any release |

What only a real iPhone can confirm is listed beside [the page that tests it](../tests/device/README.md).

## Packaging and releases

- ESM and type declarations, compiled by `tsc`, one file per module. Node does not strip types in `node_modules`, so no TypeScript source is an entry point.
- Each environment has its own `tsconfig`: DOM, WebWorker or Node. Code that uses a global from another one does not compile. An import from another environment therefore fails too, unless what it reaches uses no such global and would run anywhere. The worker declarations expect the consumer to have the `WebWorker` lib.
- `files` lists `dist` only. CI packs the package, runs publint and attw on the tarball, and imports every entry point from it.
- Before 1.0.0, a minor version may break. 1.0.0 follows once an app has run on it and the [iPhone list](../tests/device/README.md) is done.

A version tag starts `release.yml`: the full CI, then a check that the commit is on `main` and that the changelog has the version, then **one** tarball. The job that publishes downloads it, installs nothing, and sends it to npmjs.com by [trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm token exists. It [stages](https://docs.npmjs.com/staged-publishing) the version, which goes live when the owner approves it with a second factor. The GitHub release comes last, once npm has the version.

Once a version is live on npmjs.com, `github-packages.yml` copies the same tarball to GitHub Packages. npm maps a whole scope to one registry, so a project that maps `@xiphux` there cannot take this package from npmjs.com. `package.json` names no registry, so that one tarball fits both.
