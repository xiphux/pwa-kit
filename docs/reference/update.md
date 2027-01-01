# `@xiphux/pwa-kit/update`

Noticing a new version, in the page and in the service worker. The [guide](../guide/updates.md) shows which parts to use.

## `watchForUpdates`

```ts
function watchForUpdates(check: () => unknown, options?: WatchOptions): () => void;
```

Runs `check` when the page becomes visible, when it is restored from the back/forward cache, and on an interval while visible. Returns a function that stops it.

Only one check runs at a time, but one that has not finished after 30 seconds no longer holds up the next. A check that fails is ignored.

| `WatchOptions` | Type | Default | What it does |
| --- | --- | --- | --- |
| `everyMs` | `number \| null` | one hour | The interval. `null` checks only when the page is shown again |

## `registerWorker`

```ts
function registerWorker(url: string | URL, options: WorkerUpdateOptions): WorkerUpdates;
```

Registers the service worker, and calls `onUpdate` when one from another build is installed and waiting. The worker has to call [`installUpdates()`](#installupdates).

| `WorkerUpdateOptions` | Type | Default | What it does |
| --- | --- | --- | --- |
| `build` | `string` | required | This page's build, compared with the new worker's |
| `onUpdate` | `() => void` | required | A newer build is ready. Offer it to the user |
| `registration` | `RegistrationOptions` | none | Passed to `navigator.serviceWorker.register()` |
| `onError` | `(error: unknown) => void` | none | The worker could not be registered. `check()` tries again |

| `WorkerUpdates` | Type | What it does |
| --- | --- | --- |
| `check` | `() => Promise<void>` | Asks the browser to look for a new worker. Rejects if it cannot, as when offline |
| `activate` | `() => void` | Activates the waiting worker, then reloads the page. Reloads at once if none is waiting |

A page reloads when a new worker takes over only if `onUpdate` ran in it, whichever tab caused that. A first install never reloads it.

## `askWorkerBuild`

```ts
function askWorkerBuild(worker: ServiceWorker, options?: { timeoutMs?: number }): Promise<string | null>;
```

The build that a worker reports, or `null` if it does not answer within `timeoutMs`, by default 1500. The browser stops idle workers, and one that has to start first answers later, so with a short limit `null` can also mean that. `registerWorker()` uses this function with the default. It is exported for apps that register their worker in another way.

## `scriptCheck`

```ts
function scriptCheck(options?: ScriptCheckOptions): () => Promise<boolean>;
```

Returns a check that fetches the entry page and compares the first module script it names with the one this page was loaded with. It gives `true` if they differ. Anything but a good page with such a script is no update, and it never rejects.

For builds that put a content hash in the script's name. Call `scriptCheck()` as the app starts, since that is when it notes the running script.

| `ScriptCheckOptions` | Type | Default | What it does |
| --- | --- | --- | --- |
| `page` | `string` | `'/'` | The app's entry page. If it redirects, the page it leads to counts, so avoid one that sends signed-out visitors to another app |

# `@xiphux/pwa-kit/update/worker`

## `installUpdates`

```ts
function installUpdates(scope: ServiceWorkerGlobalScope, options: WorkerBuildOptions): void;
```

Answers the page's messages, and activates the worker when the page says so. Call it once, while the worker's script first runs. It never calls `skipWaiting()` by itself.

| `WorkerBuildOptions` | Type | Default | What it does |
| --- | --- | --- | --- |
| `build` | `string` | required | This build's name, the same as the page's. It has to differ in every release |
