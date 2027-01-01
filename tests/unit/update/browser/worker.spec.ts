import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  askWorkerBuild,
  registerWorker,
} from '../../../../src/update/browser/index.ts';

class FakeWorker extends EventTarget {
  state: ServiceWorkerState;
  build: string | null;
  readonly told = vi.fn();
  constructor(build: string | null, state: ServiceWorkerState = 'installed') {
    super();
    this.build = build;
    this.state = state;
  }
  postMessage(message: { type: string }, ports: MessagePort[] = []) {
    if (message.type !== 'GET_BUILD') this.told(message);
    else if (this.build) ports[0]?.postMessage(this.build);
  }
  become(state: ServiceWorkerState) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class FakeRegistration extends EventTarget {
  active: FakeWorker | null = new FakeWorker('1', 'activated');
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  update = vi.fn(async () => {});
  /** A new worker is found, and installed. */
  find(worker: FakeWorker) {
    worker.state = 'installing';
    this.installing = worker;
    this.dispatchEvent(new Event('updatefound'));
    this.installing = null;
    this.waiting = worker;
    worker.become('installed');
  }
}

let registration: FakeRegistration;
let workers: EventTarget & { register: ReturnType<typeof vi.fn> };
const reload = vi.fn();

beforeEach(() => {
  reload.mockReset();
  registration = new FakeRegistration();
  workers = Object.assign(new EventTarget(), {
    register: vi.fn(async () => registration),
  });
  vi.stubGlobal('navigator', { serviceWorker: workers });
  vi.stubGlobal('location', { reload });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = () => new Promise((done) => setTimeout(done, 20));
const takeOver = () => workers.dispatchEvent(new Event('controllerchange'));

async function setUp() {
  const onUpdate = vi.fn();
  const onError = vi.fn();
  const updates = registerWorker('/sw.js', { build: '1', onUpdate, onError });
  await settle();
  return { updates, onUpdate, onError };
}

describe('offers an update', () => {
  it('that was waiting before the page was opened', async () => {
    registration.waiting = new FakeWorker('2');
    expect((await setUp()).onUpdate).toHaveBeenCalledOnce();
  });

  it('that is still the newest when a newer one fails to install', async () => {
    registration.waiting = new FakeWorker('2');
    const newer = new FakeWorker('3', 'installing');
    registration.update.mockImplementationOnce(async () => {
      registration.installing = newer;
    });
    const { onUpdate } = await setUp();
    expect(onUpdate).not.toHaveBeenCalled();
    newer.become('redundant');
    await settle();
    expect(onUpdate).toHaveBeenCalledOnce();
  });

  it('once, when it is found twice', async () => {
    const worker = new FakeWorker('2', 'installing');
    registration.installing = worker;
    const { onUpdate } = await setUp();
    registration.find(worker);
    await settle();
    expect(onUpdate).toHaveBeenCalledOnce();
  });

  it('that is installed later', async () => {
    const { onUpdate } = await setUp();
    registration.find(new FakeWorker('2'));
    await settle();
    expect(onUpdate).toHaveBeenCalledOnce();
  });

  it('that was being installed when the page was opened', async () => {
    const worker = new FakeWorker('2', 'installing');
    registration.installing = worker;
    const { onUpdate } = await setUp();
    expect(onUpdate).not.toHaveBeenCalled();
    worker.become('installed');
    await settle();
    expect(onUpdate).toHaveBeenCalledOnce();
  });

  it('whose worker does not say which build it is', async () => {
    vi.useFakeTimers();
    registration.waiting = new FakeWorker(null);
    const onUpdate = vi.fn();
    registerWorker('/sw.js', { build: '1', onUpdate });
    await vi.advanceTimersByTimeAsync(1499);
    expect(onUpdate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onUpdate).toHaveBeenCalledOnce();
  });
});

describe('stays quiet about', () => {
  it('a worker of the build that is running', async () => {
    registration.waiting = new FakeWorker('1');
    const { onUpdate } = await setUp();
    takeOver();
    expect(onUpdate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('a waiting worker that is older than the page', async () => {
    registration.waiting = new FakeWorker('0');
    registration.update.mockImplementationOnce(async () =>
      registration.find(new FakeWorker('1')),
    );
    expect((await setUp()).onUpdate).not.toHaveBeenCalled();
  });

  it('the first install', async () => {
    registration.active = null;
    const { onUpdate } = await setUp();
    registration.find(new FakeWorker('2'));
    await settle();
    takeOver();
    expect(onUpdate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('a worker that failed to install', async () => {
    const { onUpdate } = await setUp();
    const worker = new FakeWorker('2', 'installing');
    registration.installing = worker;
    registration.dispatchEvent(new Event('updatefound'));
    worker.become('redundant');
    await settle();
    expect(onUpdate).not.toHaveBeenCalled();
  });
});

it('reloads once when another tab accepts the update', async () => {
  registration.waiting = new FakeWorker('2');
  await setUp();
  takeOver();
  takeOver();
  expect(reload).toHaveBeenCalledOnce();
});

it('reloads for a later update after the user stopped a reload', async () => {
  registration.waiting = new FakeWorker('2');
  await setUp();
  takeOver();
  registration.find(new FakeWorker('3'));
  await settle();
  takeOver();
  expect(reload).toHaveBeenCalledTimes(2);
});

describe('activate', () => {
  it('tells the worker to take over, then reloads once', async () => {
    const worker = new FakeWorker('2');
    registration.waiting = worker;
    const { updates } = await setUp();
    updates.activate();
    expect(worker.told).toHaveBeenCalledExactlyOnceWith({
      type: 'SKIP_WAITING',
    });
    expect(reload).not.toHaveBeenCalled();
    worker.become('activating');
    expect(reload).not.toHaveBeenCalled();
    worker.become('activated');
    takeOver();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('reloads at once if nothing is waiting', async () => {
    (await setUp()).updates.activate();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('reloads again after the user stopped a reload', async () => {
    const worker = new FakeWorker('2');
    registration.waiting = worker;
    const { updates } = await setUp();
    updates.activate();
    registration.waiting = null;
    worker.become('activated');
    expect(reload).toHaveBeenCalledOnce();
    updates.activate();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('reloads after 3 s if the worker does not react', async () => {
    registration.waiting = new FakeWorker('2');
    const { updates } = await setUp();
    vi.useFakeTimers();
    updates.activate();
    vi.advanceTimersByTime(3000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does not then reload a page that nobody has touched', async () => {
    registration.waiting = new FakeWorker('2');
    const { updates } = await setUp();
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: false } });
    vi.useFakeTimers();
    updates.activate();
    vi.advanceTimersByTime(3000);
    expect(reload).not.toHaveBeenCalled();
  });
});

it('checks once registered', async () => {
  const { updates } = await setUp();
  await updates.check();
  expect(registration.update).toHaveBeenCalledOnce();
});

it('reports a failed registration, and tries again at the next check', async () => {
  const error = new Error('no');
  workers.register.mockRejectedValueOnce(error);
  const { updates, onUpdate, onError } = await setUp();
  expect(onError).toHaveBeenCalledExactlyOnceWith(error);
  await updates.check();
  registration.find(new FakeWorker('2'));
  await settle();
  expect(onUpdate).toHaveBeenCalledOnce();
  vi.stubGlobal('navigator', {});
  await registerWorker('/sw.js', { build: '1', onUpdate: vi.fn() }).check();
});

describe('askWorkerBuild', () => {
  const silent = { postMessage: () => {} } as unknown as ServiceWorker;

  it.each([
    ['1.5 s', undefined, 1500],
    ['the limit it is given', { timeoutMs: 400 }, 400],
  ])('gives up on a silent worker after %s', async (_, options, ms) => {
    vi.useFakeTimers();
    const answered = vi.fn();
    void askWorkerBuild(silent, options).then(answered);
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect(answered).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(answered).toHaveBeenCalledExactlyOnceWith(null);
  });
});
