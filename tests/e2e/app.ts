import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, normalize } from 'node:path';
import { test as base } from '@playwright/test';

const ROOT = join(import.meta.dirname, '../..');
/** Where each version of the library is served from. */
const LIBRARIES = {
  new: join(ROOT, 'dist'),
  released: join(ROOT, 'node_modules/released/dist'),
};
type Version = keyof typeof LIBRARIES;

/** In every update, one side is a version ahead of the other for a while. */
export const MIXES: { page: Version; worker: Version }[] = [
  { page: 'new', worker: 'new' },
  { page: 'new', worker: 'released' },
  { page: 'released', worker: 'new' },
];

/** A small app on the built library, whose build the test can change. */
export class App {
  url = '';
  build = '1';
  /** The version of the library on each side. */
  versions = { page: 'new', worker: 'new' } as (typeof MIXES)[number];
  /** Whether the page listens for taps as it loads, or when window.listen() is called. */
  listensLate = false;

  page(): string {
    return `<!doctype html><title>App</title>
<script type="module" src="/app-${this.build}.js"></script>`;
  }

  script(): string {
    return `
import { onNotificationTap } from '/${this.versions.page}/push/browser/index.js';
import { registerWorker, scriptCheck } from '/${this.versions.page}/update/browser/index.js';
window.build = '${this.build}';
window.offers = 0;
window.taps = [];
window.listen = () => onNotificationTap((url) => window.taps.push(url));
if (!${this.listensLate}) window.listen();
window.changed = scriptCheck();
window.updates = registerWorker('/sw.js', {
  build: window.build,
  onUpdate: () => window.offers++,
  registration: { type: 'module' },
});
await navigator.serviceWorker.ready;
window.ready = true;`;
  }

  worker(): string {
    return `
import { installPush } from '/${this.versions.worker}/push/worker/index.js';
import { installUpdates } from '/${this.versions.worker}/update/worker/index.js';
installUpdates(self, { build: '${this.build}' });
self.trace = ['worker started'];
self.addEventListener('push', () => self.trace.push('push received'));
const show = self.registration.showNotification.bind(self.registration);
self.registration.showNotification = (...args) => show(...args).then(
  () => { self.trace.push('notification shown'); },
  (error) => { self.trace.push('notification refused: ' + error); throw error; },
);
installPush(self, { fallback: { title: 'Fallback' } });
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));`;
  }

  async respond(path: string): Promise<[type: string, body: string] | null> {
    if (path === '/' || path.startsWith('/page')) {
      return ['text/html', this.page()];
    }
    if (path === '/sw.js') return ['text/javascript', this.worker()];
    if (path.startsWith('/app-')) return ['text/javascript', this.script()];
    for (const [version, directory] of Object.entries(LIBRARIES)) {
      if (!path.startsWith(`/${version}/`)) continue;
      const file = join(directory, normalize(path.slice(version.length + 1)));
      return ['text/javascript', await readFile(file, 'utf8')];
    }
    return null;
  }
}

declare global {
  interface Window {
    build: string;
    offers: number;
    taps: string[];
    listen: () => () => void;
    changed: () => Promise<boolean>;
    updates: { check(): Promise<void>; activate(): void };
    ready?: boolean;
  }
}

export const test = base.extend<{ app: App }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the pattern.
  app: async ({}, use) => {
    const app = new App();
    const server = createServer(async (request, response) => {
      const found = await app
        .respond(new URL(request.url ?? '/', 'http://app').pathname)
        .catch(() => null);
      if (!found) return response.writeHead(404).end();
      const [type, body] = found;
      return response
        .writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' })
        .end(body);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    app.url = `http://localhost:${(server.address() as AddressInfo).port}`;
    await use(app);
    server.closeAllConnections();
    server.close();
  },
});

export { expect, type Page } from '@playwright/test';
