import { ask } from '../../shared/ask.js';
import { GET_BUILD, SKIP_WAITING } from '../../shared/protocol.js';
import { withTimeLimit } from '../../shared/time-limit.js';

const BUILD_TIMEOUT_MS = 1500;
/** When to reload after all, if the worker never takes over. */
const TAKEOVER_TIMEOUT_MS = 3000;
/** How long a look for a newer worker may hold up the offer of a waiting one. */
const UPDATE_TIMEOUT_MS = 10_000;

export interface WorkerUpdateOptions {
  /** This page's build, compared with what the new worker answers. */
  build: string;
  /** A newer build is ready. Offer it, or call activate(). */
  onUpdate: () => void;
  registration?: RegistrationOptions;
  /** The worker could not be registered. check() tries again. */
  onError?: (error: unknown) => void;
}

export interface WorkerUpdates {
  /** Ask the browser to look for a new worker. Rejects if it cannot, as when offline. */
  check(): Promise<void>;
  /** Activate the waiting worker, then reload the page. */
  activate(): void;
}

/**
 * The build a worker reports, or null if it does not answer within `timeoutMs`,
 * 1500 by default. The worker may have to start first.
 */
export async function askWorkerBuild(
  worker: ServiceWorker,
  { timeoutMs = BUILD_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<string | null> {
  const build = await ask(worker, { type: GET_BUILD }, timeoutMs);
  return typeof build === 'string' ? build : null;
}

/**
 * Register the service worker, and call `onUpdate` when one from another build
 * is installed.
 *
 * Once this page was offered an update it reloads when a worker takes over,
 * whichever tab caused that. Without an offer it never does: it is a first
 * install, or the page is on that build already, and a reload would interrupt
 * for nothing.
 */
export function registerWorker(
  url: string | URL,
  { build, onUpdate, registration: init, onError }: WorkerUpdateOptions,
): WorkerUpdates {
  let offered = false;
  /** Several events ask for the reload of one activation. */
  let reloading = false;
  let registration: ServiceWorkerRegistration | undefined;
  const followed = new WeakSet<ServiceWorker>();

  function reload() {
    if (reloading) return;
    reloading = true;
    location.reload();
  }

  async function consider(worker: ServiceWorker) {
    const answer = await askWorkerBuild(worker);
    // A page is often newer than its worker, which then only catches up.
    // No answer counts as an update: a needless prompt beats a lost one.
    if (answer === build || worker.state === 'redundant') return;
    offered = true;
    reloading = false;
    onUpdate();
  }

  function follow(
    worker: ServiceWorker,
    { active }: ServiceWorkerRegistration,
  ) {
    // Without an active worker beside it, this is the first install.
    if (!active || followed.has(worker)) return;
    followed.add(worker);
    void installed(worker).then(() => consider(worker));
  }

  /**
   * Offer a worker that was waiting when the page was opened, unless there is a
   * newer one. The page may be of that newer build already.
   */
  async function followWaiting(
    worker: ServiceWorker,
    found: ServiceWorkerRegistration,
  ) {
    await withTimeLimit(found.update(), UPDATE_TIMEOUT_MS).catch(() => {});
    if (found.installing) await installed(found.installing);
    if (found.waiting === worker) follow(worker, found);
  }

  async function register() {
    const found = await navigator.serviceWorker.register(url, init);
    registration = found;
    if (found.waiting) void followWaiting(found.waiting, found);
    if (found.installing) follow(found.installing, found);
    found.addEventListener('updatefound', () => {
      if (found.installing) follow(found.installing, found);
    });
  }

  const supported =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  let registered = Promise.resolve();
  if (supported) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (offered) reload();
    });
    registered = register().catch((error: unknown) => onError?.(error));
  }

  return {
    async check() {
      await registered;
      if (registration) await registration.update();
      else if (supported) await register();
    },
    activate() {
      // The user can have stopped an earlier reload, when asked about input
      // that would be lost.
      reloading = false;
      const waiting = registration?.waiting;
      if (!waiting) {
        reload();
        return;
      }
      offered = true;
      waiting.addEventListener('statechange', () => {
        if (waiting.state === 'activated') reload();
      });
      setTimeout(() => {
        // Only for a user who is there and pressed something. If onUpdate
        // called activate() by itself, this would repeat on every load.
        if (navigator.userActivation?.hasBeenActive ?? true) reload();
      }, TAKEOVER_TIMEOUT_MS);
      waiting.postMessage({ type: SKIP_WAITING });
    },
  };
}

/** Resolves once a worker has been installed, or has failed to. */
function installed(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve) => {
    if (worker.state !== 'installing') {
      resolve();
      return;
    }
    worker.addEventListener('statechange', () => resolve(), { once: true });
  });
}
