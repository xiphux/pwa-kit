import { vi } from 'vitest';

const SCOPE = 'https://app.example/';

/** Cache Storage in memory, with a real Response's one-time body. */
export function fakeCaches() {
  const stores = new Map<string, Map<string, string>>();
  const caches = {
    async open(name: string) {
      const store = stores.get(name) ?? new Map<string, string>();
      stores.set(name, store);
      return {
        async put(key: string, response: Response) {
          store.set(key, await response.text());
        },
        async match(key: string) {
          const body = store.get(key);
          return body === undefined ? undefined : new Response(body);
        },
        delete: async (key: string) => store.delete(key),
      };
    },
    delete: async (name: string) => stores.delete(name),
    keys: async () => [...stores.keys()],
  };
  return { caches: caches as unknown as CacheStorage, stores };
}

export function fakeWindow(url = SCOPE) {
  return {
    url,
    postMessage: vi.fn(),
    focus: vi.fn(async () => undefined as unknown),
  };
}

export function fakeSubscription(endpoint: string, key?: Uint8Array) {
  return {
    endpoint,
    options: { applicationServerKey: key?.buffer ?? null },
    toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: vi.fn(async () => true),
  };
}

interface Shown {
  title: string;
  options: NotificationOptions & { data?: { url?: string } };
  close: () => void;
}

/**
 * The parts of a service worker's global scope that the library uses. `fire`
 * sends an event, and settles when everything given to waitUntil() has.
 */
export function fakeScope() {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const tray: Shown[] = [];
  const windows: ReturnType<typeof fakeWindow>[] = [];
  const pushManager = {
    current: null as ReturnType<typeof fakeSubscription> | null,
    getSubscription: vi.fn(async () => pushManager.current),
    subscribe: vi.fn(async (_options: PushSubscriptionOptionsInit) => {
      pushManager.current = fakeSubscription('https://push.example/new');
      return pushManager.current;
    }),
  };
  const showNotification = vi.fn(
    async (title: string, options: Shown['options'] = {}) => {
      const shown: Shown = {
        title,
        options,
        close: () => void tray.splice(tray.indexOf(shown), 1),
      };
      tray.push(shown);
    },
  );
  const { caches, stores } = fakeCaches();
  const scope = {
    addEventListener(type: string, listener: (event: unknown) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    caches,
    clients: {
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async (_url: string) => null),
    },
    registration: {
      scope: SCOPE,
      pushManager,
      showNotification,
      getNotifications: vi.fn(async ({ tag }: { tag?: string } = {}) =>
        tray.filter((shown) => !tag || shown.options.tag === tag),
      ),
    },
    skipWaiting: vi.fn(async () => {}),
  };

  async function fire(type: string, event: object = {}) {
    const work: Promise<unknown>[] = [];
    const waitUntil = (promise: Promise<unknown>) => work.push(promise);
    for (const listener of listeners.get(type) ?? []) {
      listener({ waitUntil, ...event });
    }
    await Promise.all(work);
  }

  /** A push event with this payload: a string as it is, anything else as JSON. */
  function push(payload?: unknown) {
    const text =
      typeof payload === 'string' ? payload : JSON.stringify(payload);
    const data =
      payload === undefined
        ? null
        : { json: () => JSON.parse(text), text: () => text };
    return fire('push', { data });
  }

  function click(data: unknown = null) {
    const notification = { data, close: vi.fn() };
    return fire('notificationclick', { notification }).then(() => notification);
  }

  /** What the worker answers a page that sends `message`. */
  async function answer(message: unknown) {
    const postMessage = vi.fn();
    await fire('message', { data: message, ports: [{ postMessage }] });
    return postMessage.mock.calls[0]?.[0];
  }

  return {
    scope: scope as unknown as ServiceWorkerGlobalScope,
    fakes: scope,
    stores,
    tray,
    windows,
    fire,
    push,
    click,
    answer,
  };
}
