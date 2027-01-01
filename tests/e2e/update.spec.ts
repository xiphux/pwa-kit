import { type App, expect, MIXES, type Page, test } from './app.ts';

async function open(page: Page, app: App) {
  await page.goto(app.url);
  await page.waitForFunction(() => window.ready);
}
const offers = (page: Page) => page.evaluate(() => window.offers);
const build = (page: Page) => page.evaluate(() => window.build);
const check = (page: Page) => page.evaluate(() => window.updates.check());

/** Long enough for an offer or a reload that should not come. */
const settle = (page: Page) => page.waitForTimeout(500);

/** Notes each document that the page loads from now on. */
function countLoads(page: Page) {
  const loads: string[] = [];
  page.on('domcontentloaded', () => loads.push(page.url()));
  return loads;
}

test('a first install neither offers nor reloads', async ({ page, app }) => {
  const loads = countLoads(page);
  await open(page, app);
  await settle(page);
  expect(await offers(page)).toBe(0);
  expect(loads).toHaveLength(1);
});

for (const versions of MIXES) {
  test.describe(`${versions.page} page, ${versions.worker} worker`, () => {
    test.beforeEach(({ app }) => {
      app.versions = versions;
    });

    test('offers a new build, and moves to it once', async ({ page, app }) => {
      await open(page, app);
      app.build = '2';
      await check(page);
      await expect.poll(() => offers(page)).toBe(1);
      await settle(page);
      expect(await build(page)).toBe('1');

      const loads = countLoads(page);
      const started = Date.now();
      await page.evaluate(() => window.updates.activate());
      await page.waitForFunction(() => window.build === '2' && window.ready);
      expect(Date.now() - started).toBeLessThan(2000);
      await settle(page);
      expect(loads).toHaveLength(1);
      expect(await offers(page)).toBe(0);
    });

    test('a page on the new build is not disturbed', async ({
      page,
      context,
      app,
    }) => {
      await open(page, app);
      app.build = '2';
      await check(page);
      await expect.poll(() => offers(page)).toBe(1);

      const fresh = await context.newPage();
      const loads = countLoads(fresh);
      await open(fresh, app);
      await settle(fresh);
      expect(await offers(fresh)).toBe(0);
      await page.evaluate(() => window.updates.activate());
      await page.waitForFunction(() => window.build === '2');
      await settle(fresh);
      expect(loads).toHaveLength(1);
    });
  });
}

test('an update in one tab reloads the other that was offered it', async ({
  page,
  context,
  app,
}) => {
  await open(page, app);
  const other = await context.newPage();
  await open(other, app);
  app.build = '2';
  await check(page);
  await expect.poll(() => offers(page)).toBe(1);
  await expect.poll(() => offers(other)).toBe(1);
  await page.evaluate(() => window.updates.activate());
  for (const tab of [page, other]) {
    await tab.waitForFunction(() => window.build === '2');
  }
});

test('no change is no update', async ({ page, app }) => {
  await open(page, app);
  await check(page);
  await settle(page);
  expect(await offers(page)).toBe(0);
  expect(await page.evaluate(() => window.changed())).toBe(false);
});

test('the entry page shows a new script', async ({ page, app }) => {
  await open(page, app);
  app.build = '2';
  expect(await page.evaluate(() => window.changed())).toBe(true);
});
