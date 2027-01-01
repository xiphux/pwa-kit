import { defineConfig, devices } from '@playwright/test';

/** Runs against dist/, so build first. */
export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  projects: [
    {
      name: 'chromium',
      // The full browser: the headless shell denies every notification.
      use: { ...devices['Desktop Chrome'], channel: 'chromium' },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
      // Push and the notification tray are reached through Chromium's DevTools.
      testIgnore: '**/push.spec.ts',
    },
  ],
});
