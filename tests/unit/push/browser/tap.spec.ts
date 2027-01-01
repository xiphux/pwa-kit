import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeCaches } from '../../fake-worker-scope.ts';

type Module = typeof import('../../../../src/push/browser/index.ts');
let onNotificationTap: Module['onNotificationTap'];
let forgetNotificationTap: Module['forgetNotificationTap'];
/** What the worker answers the next claims, in order, and then null. */
let claims: unknown[];
let workers: EventTarget & { getRegistration?: () => Promise<unknown> };

beforeEach(async () => {
  // It remembers taps, as one page load does.
  vi.resetModules();
  ({ onNotificationTap, forgetNotificationTap } = await import(
    '../../../../src/push/browser/index.ts'
  ));
  claims = [];
  const active = {
    postMessage: (message: unknown, [port]: MessagePort[]) => {
      expect(message).toEqual({ type: 'pwa-kit:claim-tap' });
      port?.postMessage(claims.shift() ?? null);
    },
  };
  workers = new EventTarget();
  workers.getRegistration = async () => ({
    active,
    scope: 'https://app.example/',
  });
  vi.stubGlobal('navigator', { serviceWorker: workers });
  vi.stubGlobal('location', new URL('https://app.example/start'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const send = (data: unknown) =>
  workers.dispatchEvent(new MessageEvent('message', { data }));
const settle = () => new Promise((done) => setTimeout(done, 20));

it('opens the tap that launched the app', async () => {
  claims = [{ id: '1', url: '/x' }];
  const open = vi.fn();
  onNotificationTap(open);
  await vi.waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('/x'));
});

it('opens a tap once that arrives both ways, and spends the record', async () => {
  const open = vi.fn();
  onNotificationTap(open);
  await settle();
  claims = [{ id: '1', url: '/x' }];
  send({ type: 'pwa-kit:tap', id: '1', url: '/x' });
  expect(open).toHaveBeenCalledExactlyOnceWith('/x');
  await settle();
  expect(claims).toHaveLength(0);
  expect(open).toHaveBeenCalledOnce();
});

it('opens two taps on the same page separately', () => {
  const open = vi.fn();
  onNotificationTap(open);
  send({ type: 'pwa-kit:tap', id: '1', url: '/x' });
  send({ type: 'pwa-kit:tap', id: '2', url: '/x' });
  expect(open).toHaveBeenCalledTimes(2);
});

it('ignores where it already is, other origins and other messages', () => {
  const open = vi.fn();
  onNotificationTap(open);
  send({ type: 'pwa-kit:tap', id: '1', url: '/start' });
  send({ type: 'pwa-kit:tap', id: '2', url: '//example.org/' });
  send({ type: 'pwa-kit:tap', id: '3' });
  send({ type: 'other', id: '4', url: '/x' });
  send(null);
  expect(open).not.toHaveBeenCalled();
});

describe('includeCurrent', () => {
  const tap = { type: 'pwa-kit:tap', id: '1', url: '/start' };

  it('reports a tap on the address that is already open, once', async () => {
    const open = vi.fn();
    const other = vi.fn();
    onNotificationTap(other);
    onNotificationTap(open, { includeCurrent: true });
    await settle();
    claims = [{ id: '1', url: '/start' }];
    send(tap);
    await settle();
    expect(claims).toHaveLength(0);
    expect(open).toHaveBeenCalledExactlyOnceWith('/start');
    expect(other).not.toHaveBeenCalled();
  });

  it('leaves out the tap that opened the page there', async () => {
    claims = [{ id: '1', url: '/start' }];
    onNotificationTap(expect.unreachable, { includeCurrent: true });
    await settle();
    expect(claims).toHaveLength(0);
  });

  it('reports a tap whose record overtook its message', async () => {
    claims = [{ id: '1', url: '/start' }];
    const open = vi.fn();
    onNotificationTap(open, { includeCurrent: true });
    await settle();
    expect(open).not.toHaveBeenCalled();
    send(tap);
    expect(open).toHaveBeenCalledExactlyOnceWith('/start');
  });

  it('still ignores other origins', () => {
    onNotificationTap(expect.unreachable, { includeCurrent: true });
    send({ ...tap, url: '//example.org/start' });
  });
});

it('stops', async () => {
  claims = [{ id: '1', url: '/x' }];
  const open = vi.fn();
  onNotificationTap(open)();
  send({ type: 'pwa-kit:tap', id: '2', url: '/y' });
  await settle();
  expect(open).not.toHaveBeenCalled();
});

it('does nothing without service workers, or without one', async () => {
  workers.getRegistration = async () => undefined;
  onNotificationTap(expect.unreachable);
  await settle();
  vi.stubGlobal('navigator', {});
  onNotificationTap(expect.unreachable)();
});

it('forgets a tap that nobody claimed', async () => {
  const { caches, stores } = fakeCaches();
  vi.stubGlobal('caches', caches);
  await caches.open('pwa-kit-tap:https://app.example/');
  await caches.open('pwa-kit-tap:https://app.example/other/');
  await forgetNotificationTap();
  expect([...stores.keys()]).toEqual([
    'pwa-kit-tap:https://app.example/other/',
  ]);
});

it("forgets every tap on a page outside the worker's scope", async () => {
  const { caches, stores } = fakeCaches();
  vi.stubGlobal('caches', caches);
  await caches.open('pwa-kit-tap:https://app.example/app/');
  await caches.open('images');
  workers.getRegistration = async () => undefined;
  await forgetNotificationTap();
  expect([...stores.keys()]).toEqual(['images']);
});

it('does not fail at sign-out without a worker or storage', async () => {
  vi.stubGlobal('caches', fakeCaches().caches);
  workers.getRegistration = () => Promise.reject(new Error('no'));
  await forgetNotificationTap();
  vi.stubGlobal('caches', undefined);
  await forgetNotificationTap();
});

describe('a tap claimed while nobody listens', () => {
  beforeEach(async () => {
    claims = [{ id: '1', url: '/x' }];
    onNotificationTap(expect.unreachable)();
    await settle();
  });

  it('goes to the next listener, once', async () => {
    const open = vi.fn();
    const stop = onNotificationTap(open);
    expect(open).toHaveBeenCalledExactlyOnceWith('/x');
    stop();
    onNotificationTap(expect.unreachable);
    await settle();
  });

  it('is forgotten at sign-out', async () => {
    await forgetNotificationTap();
    onNotificationTap(expect.unreachable);
    await settle();
  });

  it('is dropped after five minutes', async () => {
    vi.useFakeTimers({ now: Date.now() + 5 * 60 * 1000 });
    onNotificationTap(expect.unreachable);
  });
});

it('hands a claim to the listener that replaced the one that made it', async () => {
  claims = [{ id: '1', url: '/x' }];
  const open = vi.fn();
  onNotificationTap(expect.unreachable)();
  onNotificationTap(open);
  await settle();
  expect(open).toHaveBeenCalledExactlyOnceWith('/x');
});

it('waits 9 s for a worker that is slow to start', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let port: MessagePort | undefined;
  const postMessage = (_message: unknown, ports: MessagePort[]) => {
    port = ports[0];
  };
  workers.getRegistration = async () => ({ active: { postMessage } });
  const open = vi.fn();
  onNotificationTap(open);
  await vi.advanceTimersByTimeAsync(9000);
  port?.postMessage({ id: '1', url: '/x' });
  vi.useRealTimers();
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
});
