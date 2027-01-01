# App updates

An installed app is mostly resumed from memory, so the browser's own check for a new version almost never runs. pwa-kit checks when the app is shown again, and has two ways to tell that there is a new version. Every option is in the [reference](../reference/update.md).

| Your app | Use |
| --- | --- |
| Has a service worker that caches it | [Ask the user](#ask-the-user) |
| Loads its page from the network | [Compare the script](#compare-the-script) |
| Registers its worker with a build plugin | [Only watch](#only-watch) |

## Ask the user

In the page:

```ts
import { registerWorker, watchForUpdates } from '@xiphux/pwa-kit/update';

const updates = registerWorker('/sw.js', { build: BUILD, onUpdate: showBanner });
watchForUpdates(updates.check);

bannerButton.onclick = () => updates.activate();
```

In the service worker:

```ts
import { installUpdates } from '@xiphux/pwa-kit/update/worker';

installUpdates(self, { build: BUILD });
```

`BUILD` is a string that differs in every release, such as a commit hash, which your bundler writes into both files. Both need the same one:

- Browsers compare a worker byte by byte, and one that is identical is no update.
- The page compares its own build with the worker's, so that it doesn't offer the version that is already running.

Don't call `skipWaiting()` yourself. A worker that activates on its own takes over before the user was asked.

`activate()` reloads the page, and every other tab that was offered the update. Save what the user is typing first.

## Compare the script

For builds that put a content hash in the script's file name, as most bundlers do:

```ts
import { scriptCheck, watchForUpdates } from '@xiphux/pwa-kit/update';

const changed = scriptCheck();
watchForUpdates(
  async () => {
    if (await changed()) location.reload();
  },
  { everyMs: null },
);
```

`everyMs: null` turns the hourly check off. The moment the app is shown again is a safe time to reload, and the middle of typing is not.

Create the check as the app starts, because that is when it notes which script is running.

## Only watch

`watchForUpdates()` runs any function, so it can drive a worker that something else registered:

```ts
watchForUpdates(() => registration.update());
```
