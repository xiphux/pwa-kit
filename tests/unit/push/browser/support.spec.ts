import { afterEach, expect, it, vi } from 'vitest';
import { pushSupport } from '../../../../src/push/browser/support.ts';

const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stub(navigator: object, window: object = {}) {
  vi.stubGlobal('navigator', { userAgent: '', ...navigator });
  vi.stubGlobal('window', window);
}
const apis = { PushManager: {}, Notification: {} };
const installed = { matchMedia: () => ({ matches: true }) };

it.each([
  ['supported', { serviceWorker: {} }, apis],
  ['supported', { serviceWorker: {}, userAgent: IPHONE }, apis],
  ['unsupported', { serviceWorker: {} }, { PushManager: {} }],
  ['unsupported', {}, apis],
  ['install-first', { serviceWorker: {}, userAgent: IPHONE }, {}],
  [
    'install-first',
    { userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 5 },
    {},
  ],
  [
    'unsupported',
    { userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 0 },
    {},
  ],
  // Too old for push, so that installing it would not help.
  ['unsupported', { userAgent: IPHONE, standalone: true }, {}],
  ['unsupported', { userAgent: IPHONE }, installed],
])('is %s with %j and %j', (support, navigator, window) => {
  stub(navigator, window);
  expect(pushSupport()).toBe(support);
});

it('is unsupported on a server', () => {
  vi.stubGlobal('window', undefined);
  expect(pushSupport()).toBe('unsupported');
});
