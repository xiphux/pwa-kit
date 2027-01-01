# Checks on a real iPhone

Some of what pwa-kit relies on cannot be seen in a desktop browser. `server.ts` serves a small app to check it with. It is not published.

```bash
pnpm build && pnpm device
```

It listens on port 8099 on every network interface, and prints the addresses. Put HTTPS in front with a tunnel or a proxy, open that address on the phone, and add the page to the Home Screen. Anyone who can reach the server can send to the devices subscribed there, so stop it afterwards.

## The list

Before 1.0.0, on an installed Home Screen app. Turn Focus off first, or notifications arrive without a sound or a banner.

1. Ten pushes in a row answered with `handled` while the app is open: the subscription survives, each banner has the message's text and makes no sound, and none stays in Notification Center.
2. A tap opens the right page with the app in front, in the background, and after a force-quit.
3. A tap long after the notification arrived, when iOS has evicted the app.
4. An update is noticed on return after a minute, and after several hours.
5. Activating the update reloads once, onto the new build.
6. The permission prompt appears from `subscribe()`.
7. After deleting and re-adding the app, `repair()` does not prompt, and `status()` shows what is missing.
8. After a VAPID key change, opening the app restores pushes.
9. A push to a phone that has been idle for an hour arrives promptly.
10. An iPad in a browser tab gets `'install-first'`.

## Results

iOS 27.3.1, 2026-12-31:

| Check | Result |
| --- | --- |
| 1 | The subscription survived ten `handled` pushes, and the next push arrived. Each of the ten showed a banner, although it was closed at once. This was before banners had the message's text, and with sounds off |
| 2 | Passed from Notification Center and after a force-quit |
| 4 | Passed after a minute away. Several hours not tried |
| 5 | Passed |
| 6 | Passed |
| 7 | Passed in part: `status()` showed permission `default` and no subscription. `repair()` is still to be tried, because the page called it only with permission granted. The deleted app's subscription was still answered with 201, but nothing was delivered for it |
| 8 | Passed |
| 9 | Passed: sent at 23:21:50, arrived within about a minute |
| 3, 10 | Not tried |
