# pwa-kit

The hard parts of being an installed web app, as a TypeScript library: web push that keeps working, and noticing app updates.

Push notifications stop arriving and installed apps stay on an old version without an error anywhere. iOS drops subscriptions, loses the tap that launches an app, and keeps an app in memory for days. pwa-kit handles those cases.

- **No framework and no runtime dependencies.** Page and worker code is under 2 KB compressed for each import.
- **Push from end to end:** subscribing and repairing in the page, notifications and taps in the service worker, encryption and sending on the server.
- **Two ways to update:** ask the user when a new service worker is waiting, or reload when the page's script has changed.
- **Your app stays yours.** It keeps its own database, routes, wording and interface.

```bash
pnpm add @xiphux/pwa-kit
```

Before 1.0.0, a minor version can break the API. The [changelog](CHANGELOG.md) says what changed.

## A quick look

In the page:

```ts
import { createPushClient, onNotificationTap } from '@xiphux/pwa-kit/push/browser';
import { registerWorker, watchForUpdates } from '@xiphux/pwa-kit/update';

const updates = registerWorker('/sw.js', { build: BUILD, onUpdate: showBanner });
watchForUpdates(updates.check);

const push = createPushClient({
  publicKey: () => api.getVapidPublicKey(),
  save: (subscription, { replaces }) => api.saveSubscription(subscription, replaces),
  remove: (endpoint) => api.removeSubscription(endpoint),
});
button.onclick = () => push.subscribe();
onNotificationTap((url) => router.go(url));
```

In the service worker:

```ts
import { installPush } from '@xiphux/pwa-kit/push/worker';
import { installUpdates } from '@xiphux/pwa-kit/update/worker';

installUpdates(self, { build: BUILD });
installPush(self, { fallback: { title: 'Something new in My App' } });
```

On the server:

```ts
import { createPushSender } from '@xiphux/pwa-kit/push/server';

const sender = createPushSender({ vapid });
await sender.send(subscription, JSON.stringify({ title: 'Hello', url: '/inbox' }));
```

## Requirements

- Node 24 or later on the server.
- A bundler for the page and the service worker. The package is ESM only.
- For push on iPhone and iPad, an app that the user has added to the Home Screen.

## Documentation

- **Guides:** [Push notifications](docs/guide/push.md) and [App updates](docs/guide/updates.md), step by step.
- **Reference:** every export and option of [`/push/browser`](docs/reference/push-browser.md), [`/push/worker`](docs/reference/push-worker.md), [`/push/server`](docs/reference/push-server.md), and [`/update` and `/update/worker`](docs/reference/update.md).
- [Design](docs/design.md): why it works the way it does.
- [Changelog](CHANGELOG.md)

## License

MIT. See [LICENSE](LICENSE).
