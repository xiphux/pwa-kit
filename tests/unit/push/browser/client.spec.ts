import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPushClient } from '../../../../src/push/browser/index.ts';
import { fakeScope, fakeSubscription } from '../../fake-worker-scope.ts';

const KEY = 'BAUG';
const KEY_BYTES = new Uint8Array([4, 5, 6]);
const OLD_KEY_BYTES = new Uint8Array([4, 9, 9]);
const json = (endpoint: string) => ({
  endpoint,
  keys: { p256dh: 'p', auth: 'a' },
});

let notification: {
  permission: NotificationPermission;
  requestPermission: ReturnType<
    typeof vi.fn<() => Promise<NotificationPermission>>
  >;
};
let manager: ReturnType<
  typeof fakeScope
>['fakes']['registration']['pushManager'];
let workers: {
  ready: Promise<unknown>;
  getRegistration: () => Promise<unknown>;
};

beforeEach(() => {
  const { registration } = fakeScope().fakes;
  manager = registration.pushManager;
  workers = {
    ready: Promise.resolve(registration),
    getRegistration: async () => registration,
  };
  notification = {
    permission: 'granted',
    requestPermission: vi.fn(async () => 'granted' as NotificationPermission),
  };
  vi.stubGlobal('navigator', { userAgent: '', serviceWorker: workers });
  vi.stubGlobal('window', { PushManager: {}, Notification: {} });
  vi.stubGlobal('Notification', notification);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setUp() {
  const store = {
    publicKey: vi.fn(async (): Promise<string | null> => KEY),
    save: vi.fn(async () => {}),
    remove: vi.fn(async (_endpoint: string) => {}),
  };
  return { ...store, client: createPushClient(store) };
}

describe('subscribe', () => {
  it('asks for permission before anything else', async () => {
    notification.permission = 'default';
    const { client, publicKey, save } = setUp();
    const subscribed = client.subscribe();
    expect(notification.requestPermission).toHaveBeenCalledOnce();
    expect(publicKey).not.toHaveBeenCalled();
    expect(await subscribed).toEqual({ ok: true });
    expect(manager.subscribe).toHaveBeenCalledExactlyOnceWith({
      userVisibleOnly: true,
      applicationServerKey: KEY_BYTES,
    });
    expect(save).toHaveBeenCalledExactlyOnceWith(
      json('https://push.example/new'),
      { replaces: undefined },
    );
  });

  it('asks at once even if a repair is still running', () => {
    notification.permission = 'default';
    const { client } = setUp();
    void client.repair(true);
    void client.subscribe();
    expect(notification.requestPermission).toHaveBeenCalledOnce();
  });

  it.each([
    ['denied', 'denied'],
    ['default', 'dismissed'],
  ] as const)('reports the answer %s as %s', async (answer, reason) => {
    notification.permission = 'default';
    notification.requestPermission.mockResolvedValue(answer);
    const { client } = setUp();
    expect(await client.subscribe()).toEqual({ ok: false, reason });
    expect(manager.subscribe).not.toHaveBeenCalled();
  });

  it('does not ask again once blocked', async () => {
    notification.permission = 'denied';
    const result = await setUp().client.subscribe();
    expect(result).toEqual({ ok: false, reason: 'denied' });
    expect(notification.requestPermission).not.toHaveBeenCalled();
  });

  it('replaces a subscription made with another key', async () => {
    const old = fakeSubscription('https://push.example/old', OLD_KEY_BYTES);
    manager.current = old;
    const { client, save } = setUp();
    expect(await client.subscribe()).toEqual({ ok: true });
    expect(old.unsubscribe).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(json('https://push.example/new'), {
      replaces: 'https://push.example/old',
    });
  });

  it('reports what stopped it', async () => {
    const error = new Error('why');
    const { client, publicKey, save } = setUp();
    publicKey.mockResolvedValueOnce(null);
    expect(await client.subscribe()).toEqual({
      ok: false,
      reason: 'not-configured',
    });
    publicKey.mockRejectedValueOnce(error);
    expect(await client.subscribe()).toEqual({
      ok: false,
      reason: 'not-saved',
      error,
    });
    manager.subscribe.mockRejectedValueOnce(error);
    expect(await client.subscribe()).toEqual({
      ok: false,
      reason: 'refused',
      error,
    });
    save.mockRejectedValueOnce(error);
    expect(await client.subscribe()).toEqual({
      ok: false,
      reason: 'not-saved',
      error,
    });
    vi.stubGlobal('window', {});
    expect(await client.subscribe()).toEqual({
      ok: false,
      reason: 'unsupported',
    });
  });

  it('gives up on a worker that never comes after 10 s', async () => {
    vi.useFakeTimers();
    workers.ready = new Promise(() => {});
    const subscribed = setUp().client.subscribe();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await subscribed).toEqual({ ok: false, reason: 'no-worker' });
  });
});

describe('repair', () => {
  it('subscribes again if the subscription is gone', async () => {
    const { client, save } = setUp();
    expect(await client.repair(true)).toEqual({ ok: true });
    expect(save).toHaveBeenCalledOnce();
  });

  it.each([
    ['the right key', KEY_BYTES],
    ['a hidden key', undefined],
  ])('saves a subscription with %s again', async (_what, key) => {
    manager.current = fakeSubscription('https://push.example/mine', key);
    const { client, save } = setUp();
    expect(await client.repair(true)).toEqual({ ok: true });
    expect(manager.subscribe).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledExactlyOnceWith(
      json('https://push.example/mine'),
      { replaces: undefined },
    );
  });

  it('never prompts, and does nothing if not wanted', async () => {
    const { client, publicKey } = setUp();
    expect(await client.repair(false)).toMatchObject({ reason: 'not-wanted' });
    notification.permission = 'default';
    expect(await client.repair(true)).toMatchObject({
      reason: 'no-permission',
    });
    expect(notification.requestPermission).not.toHaveBeenCalled();
    expect(publicKey).not.toHaveBeenCalled();
  });
});

describe('something that never answers', () => {
  const never = () => new Promise<never>(() => {});

  it.each([
    ['publicKey', 'not-saved', 10_000],
    ['save', 'not-saved', 10_000],
    ['the browser', 'refused', 30_000],
  ] as const)('%s does not hold up later calls', async (what, reason, ms) => {
    vi.useFakeTimers();
    const { client, ...store } = setUp();
    if (what === 'the browser') manager.subscribe.mockImplementationOnce(never);
    else store[what].mockImplementationOnce(never);
    const repaired = client.repair(true);
    const status = client.status();
    await vi.advanceTimersByTimeAsync(ms);
    expect(await repaired).toMatchObject({ ok: false, reason });
    expect(await status).toMatchObject({ support: 'supported' });
  });

  it('an open prompt does not hold up the settings page', async () => {
    notification.permission = 'default';
    notification.requestPermission.mockImplementationOnce(never);
    const { client } = setUp();
    void client.subscribe();
    expect(await client.status()).toMatchObject({ permission: 'default' });
    expect(await client.subscribe()).toEqual({ ok: true });
  });
});

it.each([
  ['gives undefined', async () => undefined, 'not-configured'],
  [
    'throws',
    () => {
      throw new Error('no');
    },
    'not-saved',
  ],
])('does not reject if publicKey %s', async (_what, publicKey, reason) => {
  manager.current = fakeSubscription('https://push.example/x', KEY_BYTES);
  const store = { ...setUp(), publicKey: publicKey as never };
  const client = createPushClient(store);
  expect(await client.repair(true)).toMatchObject({ ok: false, reason });
  const subscribed = reason === 'not-saved';
  expect(await client.status()).toMatchObject({ subscribed });
});

describe('unsubscribe', () => {
  it('tells the server, then the browser', async () => {
    const mine = fakeSubscription('https://push.example/mine');
    manager.current = mine;
    const { client, remove } = setUp();
    remove.mockImplementation(async () => {
      expect(mine.unsubscribe).not.toHaveBeenCalled();
    });
    expect(await client.unsubscribe()).toEqual({ removedFromServer: true });
    expect(remove).toHaveBeenCalledExactlyOnceWith('https://push.example/mine');
    expect(mine.unsubscribe).toHaveBeenCalledOnce();
  });

  it('unsubscribes the browser even if the server cannot be told', async () => {
    const mine = fakeSubscription('https://push.example/mine');
    manager.current = mine;
    const { client, remove } = setUp();
    remove.mockRejectedValue(new Error('offline'));
    expect(await client.unsubscribe()).toEqual({ removedFromServer: false });
    expect(mine.unsubscribe).toHaveBeenCalledOnce();
  });

  it('does not claim success if the browser does not say what it has', async () => {
    workers.getRegistration = () => Promise.reject(new Error('no'));
    const { client, remove } = setUp();
    expect(await client.unsubscribe()).toEqual({ removedFromServer: false });
    expect(remove).not.toHaveBeenCalled();
    expect(await client.status()).toMatchObject({ subscribed: false });
  });

  it('runs after a subscribe that was started before it', async () => {
    const { client, remove } = setUp();
    const subscribed = client.subscribe();
    expect(await client.unsubscribe()).toEqual({ removedFromServer: true });
    expect(await subscribed).toEqual({ ok: true });
    expect(remove).toHaveBeenCalledOnce();
  });

  it('runs after a repair that was started before it', async () => {
    const { client, save, remove } = setUp();
    const order: string[] = [];
    save.mockImplementation(async () => void order.push('save'));
    remove.mockImplementation(async () => void order.push('remove'));
    await Promise.all([client.repair(true), client.unsubscribe()]);
    expect(order).toEqual(['save', 'remove']);
  });
});

describe('status', () => {
  const on = { support: 'supported', permission: 'granted', subscribed: true };

  it('counts only a subscription with the current key', async () => {
    const { client, publicKey } = setUp();
    expect(await client.status()).toEqual({ ...on, subscribed: false });
    manager.current = fakeSubscription('https://push.example/x', OLD_KEY_BYTES);
    expect(await client.status()).toEqual({ ...on, subscribed: false });
    manager.current = fakeSubscription('https://push.example/x', KEY_BYTES);
    expect(await client.status()).toEqual(on);
    publicKey.mockRejectedValueOnce(new Error('offline'));
    expect(await client.status()).toEqual(on);
  });

  it('does not wait for a worker that is not there', async () => {
    workers.ready = new Promise(() => {});
    workers.getRegistration = async () => undefined;
    const status = await setUp().client.status();
    expect(status).toEqual({ ...on, subscribed: false });
  });

  it('answers without push', async () => {
    vi.stubGlobal('window', {});
    expect(await setUp().client.status()).toEqual({
      support: 'unsupported',
      permission: 'default',
      subscribed: false,
    });
  });
});
