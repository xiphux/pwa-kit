# pwa-kit

The hard parts of being an installed web app, as a TypeScript library: web push that keeps working, and noticing app updates. No framework, and no runtime dependencies.

**Not released yet.** The API can still change, and it has not been tried on a real iPhone.

Your app keeps its own database, routes, wording and interface. The [design](docs/design.md) has the whole API, and the reason for each behavior.

## Web push

In the page:

```ts
import { createPushClient, onNotificationTap } from '@xiphux/pwa-kit/push/browser';

const push = createPushClient({
  publicKey: () => api.getVapidPublicKey(),
  save: (subscription, { replaces }) => api.saveSubscription(subscription, replaces),
  remove: (endpoint) => api.removeSubscription(endpoint),
});

button.onclick = async () => {
  const result = await push.subscribe(); // asks for permission
  if (!result.ok) explain(result.reason);
};

// On each load while signed in: browsers drop subscriptions without a word.
await push.repair(settings.notificationsOn);

onNotificationTap((url) => router.go(url));
```

In the service worker:

```ts
import { installPush } from '@xiphux/pwa-kit/push/worker';

installPush(self, {
  fallback: { title: 'Something new in My App' },
  defaults: { icon: '/icon.png' },
});
```

On the server, in Node 24 or later:

```ts
import { createPushSender, parseSubscription, type PushMessage } from '@xiphux/pwa-kit/push/server';

// When a browser posts a subscription, behind your own authentication:
const parsed = parseSubscription(body);
if (!parsed.ok) return badRequest(parsed.reason);
await db.upsertByEndpoint(user, parsed.subscription);

// To send:
const sender = createPushSender({ vapid: { publicKey, privateKey, subject: 'mailto:you@example.com' } });
const message = { title: 'Hello', body: 'World', url: '/inbox' } satisfies PushMessage;
const result = await sender.send(subscription, JSON.stringify(message));
if (result.outcome === 'gone') await db.remove(subscription.endpoint);
```

`generateVapidKeys()` makes the key pair. Make it once: a new pair invalidates every subscription.

## App updates

With a service worker, ask the user:

```ts
import { registerWorker, watchForUpdates } from '@xiphux/pwa-kit/update';

const updates = registerWorker('/sw.js', { build: BUILD, onUpdate: showBanner });
watchForUpdates(updates.check);
bannerButton.onclick = () => updates.activate();
```

```ts
// In the worker. BUILD has to differ in every release.
import { installUpdates } from '@xiphux/pwa-kit/update/worker';

installUpdates(self, { build: BUILD });
```

Without one, reload when the page's script has changed:

```ts
import { scriptCheck, watchForUpdates } from '@xiphux/pwa-kit/update';

const changed = scriptCheck();
watchForUpdates(async () => { if (await changed()) location.reload(); }, { everyMs: null });
```

## License

MIT. See [LICENSE](LICENSE).
