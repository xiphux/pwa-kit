# Changelog

What changed for the apps that use pwa-kit, newest first.

## Unreleased

## v0.2.0

### Added

- `onNotificationTap` takes `includeCurrent`, which also reports a tap on the address that is already open. Use it to close a dialog over that page, or to refresh it.
- `askWorkerBuild` takes `timeoutMs`, for when a worker that does not answer should be given up on sooner or later than after 1.5 seconds.

## v0.1.0

The first release.

### Added

- Web push in the page: ask for permission and subscribe, repair a lost or outdated subscription, unsubscribe, and receive a tapped notification, also when the tap launched the app.
- Web push in the service worker: show a notification for every push, handle taps, and renew a lost subscription.
- Web push on the server: VAPID keys, encryption and sending on Node's own crypto, and a check of what browsers post.
- App updates: check when the app is shown again, and detect a new version by a waiting service worker or by the page's script.
