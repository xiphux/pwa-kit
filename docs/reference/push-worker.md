# `@xiphux/pwa-kit/push/worker`

Push in the service worker. The [guide](../guide/push.md#4-show-notifications-in-the-worker) shows how to use it.

## `installPush`

```ts
function installPush(scope: ServiceWorkerGlobalScope, options: PushWorkerOptions): void;
```

Adds the listeners for pushes, taps, closed notifications and lost subscriptions. Call it once, while the worker's script first runs.

### `PushWorkerOptions`

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `fallback` | `NotificationContent` | required | Shown if a message cannot be read, or `notification` fails or takes over 3 seconds |
| `defaults` | `NotificationContent['options']` | none | Merged under every notification's options, for example the icon |
| `notification` | see [below](#the-notification-callback) | reads a `PushMessage` | What to show for a message |
| `tapUrl` | `(notification: Notification) => string \| null` | the `url` it was shown with | Where a tap goes |
| `onTrayChange` | `(change: 'shown' \| 'removed') => void \| Promise<void>` | none | Runs after a notification is shown, tapped or closed, for example to update an icon badge |
| `resubscribe` | `SubscriptionStore` | none | The page's [`publicKey` and `save`](push-browser.md#pushclientoptions). Lets the worker replace a lost subscription and tell the server. Without it, the page's `repair()` does |

### The `notification` callback

```ts
notification?: (
  payload: unknown,
  context: { windows: readonly WindowClient[] },
) => PushNotification | Promise<PushNotification>;
```

`payload` is the message's parsed JSON, or its text if it is not JSON. `windows` are the open windows within the worker's scope.

`PushNotification` is a [`NotificationContent`](#notificationcontent) with one more field:

| Field | Type | Default | What it does |
| --- | --- | --- | --- |
| `handled` | `boolean` | `false` | A visible window has already told the user, so nothing is shown. Without a visible window, Chrome can show a notification of its own instead. Apple's devices are the exception: there the notification is shown silently and closed at once, which an iPhone still shows as a banner. Its `tag` is replaced, and `onTrayChange` is not called |

## `NotificationContent`

| Field | Type | What it is |
| --- | --- | --- |
| `title` | `string` | Required. An empty one shows the fallback |
| `url` | `string` | Same-origin path that a tap opens. Without one, a tap only brings the app forward |
| `options` | `NotificationOptions`, and `renotify` | Passed to `showNotification()`. `data` has to be an object, because `url` is stored in it as `data.url`. A `data.url` of your own works too, if you leave out `url` |

If the browser refuses the options, the fallback's title is shown alone.

## `PushMessage`

```ts
interface PushMessage {
  title: string;
  body?: string;
  tag?: string; // replaces a notification with the same tag
  url?: string; // same-origin path that a tap opens
}
```

The default format. Send it with `JSON.stringify()`. Unknown fields are ignored, and later versions only ever add to it. `/push/server` exports the type as well.

## Types from the page

`SubscriptionStore` and [`SubscriptionJson`](push-browser.md#subscriptionjson) are the same as in `/push/browser`.
