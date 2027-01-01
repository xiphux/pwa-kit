import { afterEach, expect, it, vi } from 'vitest';
import {
  installPush,
  type PushWorkerOptions,
} from '../../../../src/push/worker/index.ts';
import { fakeScope, fakeWindow } from '../../fake-worker-scope.ts';

const MINUTE = 60_000;
const CLAIM = { type: 'pwa-kit:claim-tap' };

function setUp(options: Partial<PushWorkerOptions> = {}) {
  const worker = fakeScope();
  installPush(worker.scope, { fallback: { title: 'App' }, ...options });
  return worker;
}
afterEach(() => {
  vi.useRealTimers();
});

it('tells an open window where to go, then focuses it', async () => {
  const { click, windows, fakes } = setUp();
  const window = fakeWindow();
  windows.push(window);
  const notification = await click({ url: '/x?a=1#b' });
  expect(notification.close).toHaveBeenCalled();
  expect(window.postMessage).toHaveBeenCalledExactlyOnceWith({
    type: 'pwa-kit:tap',
    id: expect.any(String),
    url: '/x?a=1#b',
  });
  const [posted] = window.postMessage.mock.invocationCallOrder;
  const [focused] = window.focus.mock.invocationCallOrder;
  expect(posted).toBeLessThan(focused ?? 0);
  expect(fakes.clients.openWindow).not.toHaveBeenCalled();
});

it('opens a window if there is none in the app', async () => {
  const { click, windows, fakes } = setUp();
  fakes.registration.scope = 'https://app.example/app/';
  windows.push(fakeWindow('https://app.example/other/'));
  await click({ url: '/app/x' });
  expect(fakes.clients.openWindow).toHaveBeenCalledExactlyOnceWith(
    'https://app.example/app/x',
  );
});

it('records the tap for a page that was not listening, once', async () => {
  const { click, windows, answer } = setUp();
  const window = fakeWindow();
  windows.push(window);
  await click({ url: '/x' });
  const { id } = window.postMessage.mock.calls[0]?.[0] ?? {};
  expect(await answer(CLAIM)).toEqual({ id, url: '/x' });
  expect(await answer(CLAIM)).toBeNull();
});

it('gives a tap to one of two pages that ask at once', async () => {
  const { click, answer } = setUp();
  await click({ url: '/x' });
  const answers = await Promise.all([answer(CLAIM), answer(CLAIM)]);
  expect(answers.filter(Boolean)).toHaveLength(1);
});

it('leaves the tap of another app on the origin alone', async () => {
  const { click, answer, stores } = setUp();
  const other = 'pwa-kit-tap:https://app.example/other/';
  stores.set(other, new Map([['https://pwa-kit.invalid/tap', '{}']]));
  expect(await answer(CLAIM)).toBeNull();
  await click({ url: '/x' });
  expect(stores.get(other)?.size).toBe(1);
});

it('answers only when a record being written is there', async () => {
  const { click, answer } = setUp();
  const clicked = click({ url: '/x' });
  expect(await answer(CLAIM)).toMatchObject({ url: '/x' });
  await clicked;
});

it('opens the window without waiting for the record', async () => {
  const { click, fakes } = setUp();
  let finish = () => {};
  const slow = new Promise<never>((_resolve, reject) => {
    finish = () => reject(new Error('slow'));
  });
  vi.spyOn(fakes.caches, 'open').mockReturnValue(slow);
  const clicked = click({ url: '/x' });
  await vi.waitFor(() => expect(fakes.clients.openWindow).toHaveBeenCalled());
  finish();
  await clicked;
});

it('forgets a tap after five minutes, or if the clock went back', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 100 * MINUTE });
  const { click, answer } = setUp();
  await click({ url: '/x' });
  vi.setSystemTime(105 * MINUTE);
  expect(await answer(CLAIM)).toMatchObject({ url: '/x' });
  await click({ url: '/x' });
  vi.setSystemTime(110 * MINUTE + 1);
  expect(await answer(CLAIM)).toBeNull();
  await click({ url: '/x' });
  vi.setSystemTime(MINUTE);
  expect(await answer(CLAIM)).toBeNull();
});

it.each([
  ['another version', { v: 2, id: 'i', url: '/x', at: Date.now() }],
  ['no URL', { v: 1, id: 'i', at: Date.now() }],
  ['no object', null],
])('ignores a record with %s, and drops it', async (_what, record) => {
  const { answer, stores } = setUp();
  const key = 'https://pwa-kit.invalid/tap';
  const cache = 'pwa-kit-tap:https://app.example/';
  stores.set(cache, new Map([[key, JSON.stringify(record)]]));
  expect(await answer(CLAIM)).toBeNull();
  expect(stores.get(cache)?.size).toBe(0);
});

it.each([
  ['none', null],
  ['another origin', { url: 'https://example.org/x' }],
  ['another origin, without a scheme', { url: '//example.org/x' }],
  ['a script', { url: 'javascript:alert(1)' }],
  ['no text', { url: 5 }],
])('only brings the app forward if the URL is %s', async (_what, data) => {
  const { click, windows, answer, fakes } = setUp();
  await click(data);
  expect(fakes.clients.openWindow).toHaveBeenCalledExactlyOnceWith(
    'https://app.example/',
  );
  const window = fakeWindow();
  windows.push(window);
  await click(data);
  expect(window.focus).toHaveBeenCalled();
  expect(window.postMessage).not.toHaveBeenCalled();
  expect(await answer(CLAIM)).toBeNull();
});

it('takes the URL from the app, which may fail', async () => {
  const tapUrl = vi.fn(({ data }: Notification) => `/chat/${data.id}`);
  const { click, fakes } = setUp({ tapUrl });
  await click({ id: 7 });
  tapUrl.mockImplementationOnce(() => {
    throw new Error('no');
  });
  await click();
  expect(fakes.clients.openWindow.mock.calls).toEqual([
    ['https://app.example/chat/7'],
    ['https://app.example/'],
  ]);
});

it('survives a window that refuses focus', async () => {
  const { click, windows, fakes } = setUp();
  const window = fakeWindow();
  window.focus.mockRejectedValue(new Error('no'));
  windows.push(window);
  await click({ url: '/x' });
  expect(fakes.clients.openWindow).not.toHaveBeenCalled();
});

it('leaves other messages alone', async () => {
  const { answer } = setUp();
  expect(await answer('hello')).toBeUndefined();
  expect(await answer(null)).toBeUndefined();
});
