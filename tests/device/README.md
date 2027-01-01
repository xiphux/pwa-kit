# Checks on a real iPhone

Some of what pwa-kit relies on cannot be seen in a desktop browser. `server.ts` serves a small app to check it with. It is not published.

```bash
pnpm build && pnpm device
```

Serve port 8099 to the phone over HTTPS, for example with a tunnel, and add the page to the Home Screen. Anyone who can open it can send to the devices subscribed there, so take it down afterwards.

## The list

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
