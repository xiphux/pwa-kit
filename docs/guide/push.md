# Push notifications

Push has three parts: the page asks for permission and subscribes, your server stores the subscription and sends to it, and the service worker shows what arrives. Every option is in the reference for [the page](../reference/push-browser.md), [the worker](../reference/push-worker.md) and [the server](../reference/push-server.md).

## 1. Make a key pair

Push services identify your server by a VAPID key pair. Make one, once, and keep the private key with your other secrets:

```bash
node -e "import('@xiphux/pwa-kit/push/server').then((p) => console.log(p.generateVapidKeys()))"
```

A new pair invalidates every subscription. Devices recover as their users open the app, through [`repair()`](#5-keep-the-subscription-alive).

Keys made with the `web-push` package work as they are, and so do subscriptions stored with it.

## 2. Add the routes

Your server needs three routes, each behind your own authentication, rate limits and CSRF protection:

```ts
import { parseSubscription } from '@xiphux/pwa-kit/push/server';

// Give the page the public key.
app.get('/push/key', () => vapid.publicKey);

// Store a subscription.
app.post('/push/subscription', async ({ user, session, body }) => {
  const parsed = parseSubscription(body.subscription);
  if (!parsed.ok) return badRequest(parsed.reason);
  await db.upsertByEndpoint({ user, session, ...parsed.subscription });
  await db.removeOtherSubscriptions(session, parsed.subscription.endpoint);
  if (body.replaces) await db.removeSubscription(user, body.replaces);
});

// Delete one.
app.delete('/push/subscription', ({ user, body }) => db.removeSubscription(user, body.endpoint));
```

Four rules for the table:

- **One row per endpoint.** An endpoint that arrives under another account replaces the old row, since the device has changed hands.
- **Tie the row to the session that saved it**, and delete the two together. Otherwise a signed-out device goes on receiving. Sessions also have to expire: an app that the user deleted cannot tell your server, and Apple goes on answering `sent` for it for a while.
- **One row per session.** When a session saves a subscription, delete its other rows. A browser can lose a subscription without being able to name it afterwards, and a row left behind may never report `gone`.
- **Always use `parseSubscription()`.** The endpoint is a URL that a client chose and your server will post to. See [Security](../design.md#security).

## 3. Subscribe in the page

A subscription belongs to a service worker, so register yours when the app starts:

```ts
navigator.serviceWorker?.register('/sw.js').catch(reportError);
```

Skip this if something registers it already, such as [`registerWorker()`](updates.md#ask-the-user) or a build plugin. Without a worker, `subscribe()` fails with `no-worker` after 10 seconds.

Then create the client:

```ts
import { createPushClient, pushSupport } from '@xiphux/pwa-kit/push/browser';

export const push = createPushClient({
  publicKey: () => api.getVapidPublicKey(),
  save: (subscription, { replaces }) => api.saveSubscription(subscription, replaces),
  remove: (endpoint) => api.removeSubscription(endpoint),
});

if (pushSupport() === 'install-first') {
  // An iPhone or iPad browser tab: explain how to add the app to the Home Screen.
}

enableButton.onclick = async () => {
  const result = await push.subscribe();
  if (!result.ok) explain(result.reason);
};
```

Call `subscribe()` directly from the click handler. iOS shows the permission prompt only during a user gesture, and anything awaited before it can use the gesture up.

## 4. Show notifications in the worker

```ts
import { installPush } from '@xiphux/pwa-kit/push/worker';

installPush(self, {
  fallback: { title: 'Something new in My App' },
  defaults: { icon: '/icon.png', badge: '/badge.png' },
});
```

Call it while the worker's script first runs, not inside an event. In TypeScript, a worker file needs the `WebWorker` lib and `declare const self: ServiceWorkerGlobalScope`.

### A format of your own

By default a message is a [`PushMessage`](../reference/push-worker.md#pushmessage). To send something else, say what to show for it:

```ts
installPush(self, {
  fallback: { title: 'Something new in My App' },
  notification: (payload) => {
    const order = payload as Order;
    return { title: `Order ${order.number} has shipped`, url: `/orders/${order.id}` };
  },
});
```

A device's worker can be older than your server. Only ever add fields to a message, and ignore the ones you don't know.

### When the app is already open

The callback also gets the open windows. If one of them tells the user itself, say so with `handled`:

```ts
notification: (payload, { windows }) => {
  const content = toNotification(payload);
  const open = windows.find((window) => window.focused);
  open?.postMessage({ type: 'new-message', payload });
  return { ...content, handled: open !== undefined };
},
```

Nothing is then shown, except on Apple devices. An iPhone still shows a banner, without a sound, because WebKit [removes a subscription](../design.md#every-push-shows-something) whose pushes show nothing.

## 5. Keep the subscription alive

Browsers and push services drop subscriptions without telling anyone. Keep your own record of whether the user wants notifications, and on each page load while they are signed in:

```ts
await push.repair(settings.notificationsOn);
```

It never prompts and never rejects. It replaces a lost subscription, or one made with an old key, and saves a good one again, in case your server lost it.

The worker can also do this earlier, in browsers that say when a subscription is lost. Give it the same `publicKey` and `save`:

```ts
installPush(self, { fallback, resubscribe: { publicKey, save } });
```

## 6. Open the right page on a tap

```ts
import { onNotificationTap } from '@xiphux/pwa-kit/push/browser';

onNotificationTap((url) => router.go(url));
```

Call it early, once your router can navigate. It also delivers the tap that launched the app, which iOS would otherwise lose.

A tap on the address that is already open is left out. If a dialog or old content could be covering that page, ask for it with `{ includeCurrent: true }` as the second argument, and close the dialog or refresh the page.

## 7. Send

```ts
import { createPushSender, type PushMessage, retryDelayMs } from '@xiphux/pwa-kit/push/server';

const sender = createPushSender({
  vapid: { publicKey, privateKey, subject: 'mailto:you@example.com' },
});

const message: PushMessage = { title: 'Hello', body: 'World', url: '/inbox' };
const result = await sender.send(subscription, JSON.stringify(message));

switch (result.outcome) {
  case 'gone':
    await db.removeSubscription(user, subscription.endpoint);
    break;
  case 'retry':
    await queue.add(job, { delay: retryDelayMs(job.failures + 1, result.retryAfterMs) });
    break;
  case 'rejected':
    log.warn('Push rejected', result.status, result.detail);
    break;
}
```

`send()` makes one attempt and never rejects. Whether to try again is your decision, because only your app knows if the message is still true by then.

To send to many subscriptions, keep only some of them in flight, such as 50. Each `send()` encrypts first, and its timeout starts right after, so thousands started at once block your server and can time out as `retry`:

```ts
const waiting = subscriptions.values();
const work = async () => {
  for (const subscription of waiting) {
    const result = await sender.send(subscription, payload);
    // Handle the result as above.
  }
};
await Promise.all(Array.from({ length: 50 }, work));
```

Delete a subscription on `gone` only. A `rejected` push usually means that the VAPID setup is wrong, and deleting on it could wipe every subscription you have.

The push service cannot read a message, but the lock screen shows it. Keep private content out of it if that matters to your users.

### Send a test to this device

A test button has to name this browser's row. If every browser has a session of its own, send to the row of the session that asks. Otherwise, have your server answer a save with the row's ID, and remember it in the page:

```ts
let deviceId: string | undefined;

const push = createPushClient({
  save: async (subscription, { replaces }) => {
    deviceId = await api.saveSubscription(subscription, replaces);
  },
  // publicKey and remove as before
});
```

`repair()` saves a good subscription again on each page load, so the ID is known soon after the app starts. Check on the server that the row belongs to the user. Use an ID and not the endpoint, which is a [secret](../design.md#security).

## 8. Turn it off

```ts
await push.unsubscribe();
```

At sign-out, also call `forgetNotificationTap()`, so that a tap nobody has opened yet doesn't reach the next person to sign in.

For a settings page, `status()` says whether this browser is supported, permitted and subscribed, without prompting.
