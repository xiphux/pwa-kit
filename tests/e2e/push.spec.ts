import type { Worker } from '@playwright/test';
import { type App, expect, MIXES, type Page, test } from './app.ts';

test.beforeEach(async ({ context, app }) => {
  await context.grantPermissions(['notifications'], { origin: app.url });
});

const trace = (worker: Worker): Promise<string[]> =>
  worker.evaluate(() => Reflect.get(globalThis, 'trace'));

/** After a failure, says how far the push came. */
test.afterEach(async ({ context, page }, { status, expectedStatus }) => {
  if (status === expectedStatus) return;
  for (const worker of context.serviceWorkers()) {
    console.log('Service worker:', worker.url(), await trace(worker));
  }
  const found = await page.evaluate(async () => ({
    permission: Notification.permission,
    workers: (await navigator.serviceWorker.getRegistrations()).map(
      ({ active }) => active?.state,
    ),
  }));
  console.log('Page:', found);
});

async function open(page: Page, app: App, path = '/'): Promise<Worker> {
  await page.goto(app.url + path);
  await page.waitForFunction(() => window.ready);
  const [worker] = page.context().serviceWorkers();
  if (!worker) throw new Error('No service worker');
  return worker;
}

/**
 * A push event from the browser itself, as if from its push service. Waits until
 * its notification is up: without a desktop's notification service, as in CI,
 * Chromium loses one that getNotifications() asks for while it is being shown.
 */
async function push(page: Page, app: App, data: string) {
  const session = await page.context().newCDPSession(page);
  const registration = new Promise<string>((found) => {
    session.on('ServiceWorker.workerRegistrationUpdated', (event) => {
      const [first] = event.registrations;
      if (first) found(first.registrationId);
    });
  });
  await session.send('ServiceWorker.enable');
  await session.send('ServiceWorker.deliverPushMessage', {
    origin: app.url,
    registrationId: await registration,
    data,
  });
  const [worker] = page.context().serviceWorkers();
  if (!worker) throw new Error('No service worker');
  await expect.poll(() => trace(worker)).toContain('notification shown');
}

const shown = (page: Page) =>
  page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    const notifications = (await registration?.getNotifications()) ?? [];
    return notifications.map(({ title, body, tag }) => ({ title, body, tag }));
  });

/** Chromium has no way to tap, so this sends the event that a tap does. */
const tap = (worker: Worker) =>
  worker.evaluate(async () => {
    const scope = globalThis as unknown as ServiceWorkerGlobalScope;
    const [notification] = await scope.registration.getNotifications();
    if (!notification) throw new Error('Nothing to tap');
    scope.dispatchEvent(
      new NotificationEvent('notificationclick', { notification }),
    );
  });

test('a push shows its notification', async ({ page, app }) => {
  await open(page, app);
  const message = { title: 'Hi', body: 'There', tag: 't', url: '/page/1' };
  const started = Date.now();
  await push(page, app, JSON.stringify(message));
  await expect
    .poll(() => shown(page))
    .toEqual([{ title: 'Hi', body: 'There', tag: 't' }]);
  expect(Date.now() - started).toBeLessThan(1000);
});

test('an unreadable push shows the fallback', async ({ page, app }) => {
  await open(page, app);
  await push(page, app, 'not json');
  await expect.poll(() => shown(page)).toMatchObject([{ title: 'Fallback' }]);
});

for (const versions of MIXES) {
  test.describe(`${versions.page} page, ${versions.worker} worker`, () => {
    test.beforeEach(({ app }) => {
      app.versions = versions;
    });

    test('a tap reaches a running page once', async ({ page, app }) => {
      const worker = await open(page, app);
      await push(page, app, JSON.stringify({ title: 'Hi', url: '/page/1' }));
      await expect.poll(() => shown(page)).toHaveLength(1);
      const started = Date.now();
      await tap(worker);
      await expect
        .poll(() => page.evaluate(() => window.taps))
        .toEqual(['/page/1']);
      expect(Date.now() - started).toBeLessThan(1000);
      expect(await shown(page)).toEqual([]);

      await page.waitForTimeout(300);
      await page.reload();
      await page.waitForFunction(() => window.ready);
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => window.taps)).toEqual([]);
    });

    test('a tap waits for a page that was not listening yet', async ({
      page,
      app,
    }) => {
      app.listensLate = true;
      const worker = await open(page, app);
      await push(page, app, JSON.stringify({ title: 'Hi', url: '/page/1' }));
      await expect.poll(() => shown(page)).toHaveLength(1);
      await tap(worker);
      await page.waitForTimeout(300);
      await page.evaluate(() => window.listen());
      await expect
        .poll(() => page.evaluate(() => window.taps))
        .toEqual(['/page/1']);
    });
  });
}
