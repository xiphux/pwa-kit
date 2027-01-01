import { expect, it, vi } from 'vitest';
import { installPush } from '../../../../src/push/worker/index.ts';
import { fakeScope, fakeSubscription } from '../../fake-worker-scope.ts';

const oldKey = new Uint8Array([4, 1, 2]);
const oldSubscription = fakeSubscription('https://push.example/old', oldKey);
const saved = (endpoint: string) => ({
  endpoint,
  keys: { p256dh: 'p', auth: 'a' },
});

function setUp(withStore = true) {
  const worker = fakeScope();
  const store = {
    publicKey: vi.fn(async (): Promise<string | null> => 'BAUG'),
    save: vi.fn(async () => {}),
  };
  installPush(worker.scope, {
    fallback: { title: 'App' },
    resubscribe: withStore ? store : undefined,
  });
  const { pushManager } = worker.fakes.registration;
  const change = (event: object = {}) =>
    worker.fire('pushsubscriptionchange', event);
  return { store, pushManager, change };
}

it("saves the browser's new subscription", async () => {
  const { store, pushManager, change } = setUp();
  const newSubscription = fakeSubscription('https://push.example/next');
  await change({ oldSubscription, newSubscription });
  expect(pushManager.subscribe).not.toHaveBeenCalled();
  expect(store.save).toHaveBeenCalledExactlyOnceWith(
    saved('https://push.example/next'),
    { replaces: 'https://push.example/old' },
  );
});

it("subscribes with the old one's key", async () => {
  const { store, pushManager, change } = setUp();
  await change({ oldSubscription, newSubscription: null });
  expect(pushManager.subscribe).toHaveBeenCalledExactlyOnceWith({
    userVisibleOnly: true,
    applicationServerKey: oldKey.buffer,
  });
  expect(store.publicKey).not.toHaveBeenCalled();
  expect(store.save).toHaveBeenCalledWith(saved('https://push.example/new'), {
    replaces: 'https://push.example/old',
  });
});

it("subscribes with the server's key in Firefox, which names neither", async () => {
  const { store, pushManager, change } = setUp();
  await change();
  expect(pushManager.subscribe).toHaveBeenCalledExactlyOnceWith({
    userVisibleOnly: true,
    applicationServerKey: new Uint8Array([4, 5, 6]),
  });
  expect(store.save).toHaveBeenCalledWith(saved('https://push.example/new'), {
    replaces: undefined,
  });
});

it('renews without a store, for the page to save later', async () => {
  const { pushManager, change } = setUp(false);
  await change({ oldSubscription });
  expect(pushManager.subscribe).toHaveBeenCalledOnce();
  pushManager.current = null;
  await change();
  expect(pushManager.subscribe).toHaveBeenCalledOnce();
});

it('does nothing if push is not configured any more', async () => {
  const { store, pushManager, change } = setUp();
  store.publicKey.mockResolvedValue(null);
  await change();
  expect(pushManager.subscribe).not.toHaveBeenCalled();
  expect(store.save).not.toHaveBeenCalled();
});

it('never rejects', async () => {
  const { store, pushManager, change } = setUp();
  store.save.mockRejectedValue(new Error('signed out'));
  await change({ oldSubscription });
  pushManager.current = null;
  pushManager.subscribe.mockRejectedValue(new Error('denied'));
  await change({ oldSubscription });
});
