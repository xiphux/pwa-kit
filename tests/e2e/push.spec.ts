import type { Worker } from '@playwright/test';
import { type App, expect, type Page, test } from './app.ts';

test.beforeEach(async ({ context, app }) => {
  await context.grantPermissions(['notifications'], { origin: app.url });
});

async function open(page: Page, app: App, path = '/'): Promise<Worker> {
  await page.goto(app.url + path);
  await page.waitForFunction(() => window.ready);
  const [worker] = page.context().serviceWorkers();
  if (!worker) throw new Error('No service worker');
  return worker;
}

/** A push event from the browser itself, as if from its push service. */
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
