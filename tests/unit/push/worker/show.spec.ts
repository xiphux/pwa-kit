import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installPush,
  type PushWorkerOptions,
} from '../../../../src/push/worker/index.ts';
import {
  fakeScope,
  fakeSubscription,
  fakeWindow,
} from '../../fake-worker-scope.ts';

const fallback = { title: 'App' };
const APPLE = 'https://web.push.apple.com/x';

function setUp(options: Partial<PushWorkerOptions> = {}) {
  const worker = fakeScope();
  installPush(worker.scope, { fallback, ...options });
  return worker;
}
afterEach(() => {
  vi.useRealTimers();
});

it('shows a PushMessage, over the defaults', async () => {
  const { push, tray } = setUp({ defaults: { icon: '/i.png', body: 'none' } });
  await push({ title: 'Hi', body: 'There', tag: 't', url: '/x', later: 1 });
  expect(tray).toMatchObject([
    {
      title: 'Hi',
      options: { icon: '/i.png', body: 'There', tag: 't', data: { url: '/x' } },
    },
  ]);
});

it.each([
  ['no payload', undefined],
  ['text', 'hello'],
  ['no title', { body: 'x' }],
  ['an empty title', { title: '' }],
  ['a title that is not text', { title: 5 }],
  ['null', null],
])('shows the fallback for %s', async (_what, payload) => {
  const { push, tray } = setUp();
  await push(payload);
  expect(tray.map((shown) => shown.title)).toEqual(['App']);
});

describe('with a callback', () => {
  it('gives it the payload, or its text, and the open windows', async () => {
    const notification = vi.fn(() => ({ title: 'Mine', url: '/mine' }));
    const { push, tray, windows } = setUp({ notification });
    windows.push(fakeWindow());
    await push({ any: 'format' });
    await push('plain');
    expect(notification.mock.calls).toEqual([
      [{ any: 'format' }, { windows }],
      ['plain', { windows }],
    ]);
    expect(tray[0]?.options.data).toEqual({ url: '/mine' });
  });

  it('leaves out the windows of other apps on the origin', async () => {
    const notification = vi.fn((_payload: unknown, _context: object) => ({
      title: 'x',
    }));
    const { push, windows, fakes } = setUp({ notification });
    fakes.registration.scope = 'https://app.example/app/';
    const own = fakeWindow('https://app.example/app/inbox');
    windows.push(fakeWindow('https://app.example/other/'), own);
    await push({});
    expect(notification.mock.calls[0]?.[1]).toEqual({ windows: [own] });
  });

  it("keeps the app's data beside the URL", async () => {
    const { push, tray } = setUp({
      notification: () => ({
        title: 'x',
        url: '/x',
        options: { data: { a: 1 } },
      }),
    });
    await push({});
    expect(tray[0]?.options.data).toEqual({ a: 1, url: '/x' });
  });

  it.each([
    ['the options', { options: { data: { url: '/mine' } } }, '/mine'],
    [
      'url, over the options',
      { url: '/x', options: { data: { url: '/mine' } } },
      '/x',
    ],
    ['the defaults', {}, '/home'],
  ])('takes the URL from %s', async (_what, content, url) => {
    const { push, tray } = setUp({
      defaults: { data: { url: '/home' } },
      notification: () => ({ title: 'x', ...content }),
    });
    await push({});
    expect(tray[0]?.options.data).toEqual({ url });
  });

  it.each([
    [
      'throws',
      () => {
        throw new Error('no');
      },
    ],
    ['rejects', () => Promise.reject(new Error('no'))],
    ['returns nothing', () => undefined as never],
  ])('shows the fallback if it %s', async (_what, notification) => {
    const { push, tray } = setUp({ notification });
    await push({});
    expect(tray.map((shown) => shown.title)).toEqual(['App']);
  });

  it('shows the fallback if it takes over 3 s', async () => {
    vi.useFakeTimers();
    const { push, tray } = setUp({ notification: () => new Promise(() => {}) });
    const pushed = push({});
    await vi.advanceTimersByTimeAsync(2999);
    expect(tray).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await pushed;
    expect(tray).toHaveLength(1);
  });
});

it('shows a plain fallback if the browser refuses the options', async () => {
  const { push, tray, fakes } = setUp();
  fakes.registration.showNotification.mockRejectedValueOnce(new TypeError());
  await push({ title: 'Hi' });
  expect(tray).toMatchObject([{ title: 'App', options: {} }]);
});

describe('after a handled push', () => {
  const notification = () => ({
    title: 'Hi',
    url: '/x',
    options: { body: 'There', tag: 'chat', vibrate: [1] },
    handled: true,
  });

  it('shows a silent notification to Apple, and closes it', async () => {
    const { push, tray, fakes } = setUp({
      notification,
      defaults: { icon: '/i.png', vibrate: [1] } as never,
    });
    fakes.registration.pushManager.current = fakeSubscription(APPLE);
    await push({});
    expect(fakes.registration.showNotification).toHaveBeenCalledExactlyOnceWith(
      'Hi',
      {
        icon: '/i.png',
        body: 'There',
        silent: true,
        tag: 'pwa-kit:handled',
        data: { url: '/x' },
      },
    );
    expect(tray).toHaveLength(0);
  });

  it('leaves an unread notification with the same tag alone', async () => {
    const { push, tray, fakes } = setUp({
      notification: (payload) => ({ ...notification(), handled: !!payload }),
    });
    fakes.registration.pushManager.current = fakeSubscription(APPLE);
    await push(0);
    await push(1);
    expect(tray).toMatchObject([{ options: { tag: 'chat' } }]);
  });

  it.each([
    ['another push service', fakeSubscription('https://fcm.googleapis.com/x')],
    ['a look-alike', fakeSubscription('https://push.apple.com.example.org/x')],
  ])('shows nothing with %s', async (_what, subscription) => {
    const { push, fakes } = setUp({ notification });
    fakes.registration.pushManager.current = subscription;
    await push({});
    expect(fakes.registration.showNotification).not.toHaveBeenCalled();
  });
});

it.each([
  ['there is no subscription', async () => null],
  ['the browser fails', () => Promise.reject(new Error('no'))],
  ['the browser does not answer', () => new Promise<null>(() => {})],
])(
  'takes care of Apple after a handled push if %s',
  async (_what, getSubscription) => {
    vi.useFakeTimers();
    const notification = () => ({ title: 'Hi', handled: true });
    const { push, fakes } = setUp({ notification });
    fakes.registration.pushManager.getSubscription = getSubscription as never;
    const pushed = push({});
    await vi.advanceTimersByTimeAsync(1000);
    await pushed;
    expect(fakes.registration.showNotification).toHaveBeenCalledOnce();
  },
);

it('keeps a default that the message leaves out', async () => {
  const defaults = { tag: 'app', body: 'Open the app', renotify: true };
  const { push, tray } = setUp({ defaults });
  await push({ title: 'Hi' });
  expect(tray).toMatchObject([{ title: 'Hi', options: defaults }]);
});

describe('onTrayChange', () => {
  it('runs after a notification is shown, tapped or closed', async () => {
    const onTrayChange = vi.fn();
    const { push, click, fire } = setUp({ onTrayChange });
    await push({ title: 'Hi' });
    await click();
    await fire('notificationclose');
    expect(onTrayChange.mock.calls).toEqual([
      ['shown'],
      ['removed'],
      ['removed'],
    ]);
  });

  it('does not run after a handled push', async () => {
    const onTrayChange = vi.fn();
    const notification = () => ({ title: 'Hi', handled: true });
    const { push } = setUp({ onTrayChange, notification });
    await push({});
    expect(onTrayChange).not.toHaveBeenCalled();
  });

  it('cannot fail the push', async () => {
    const { push, tray } = setUp({
      onTrayChange: () => Promise.reject(new Error('no badge')),
    });
    await push({ title: 'Hi' });
    expect(tray).toHaveLength(1);
  });
});
