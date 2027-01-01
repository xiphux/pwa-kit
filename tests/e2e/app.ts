import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, normalize } from 'node:path';
import { test as base } from '@playwright/test';

const DIST = join(import.meta.dirname, '../../dist');

/** A small app on the built library, whose build the test can change. */
export class App {
  url = '';
  build = '1';
  /** Whether the page listens for taps as it loads, or when window.listen() is called. */
  listensLate = false;

  page(): string {
    return `<!doctype html><title>App</title>
<script type="module" src="/app-${this.build}.js"></script>`;
  }

  script(): string {
    return `
import { onNotificationTap } from '/dist/push/browser/index.js';
import { registerWorker, scriptCheck } from '/dist/update/browser/index.js';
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
import { installPush } from '/dist/push/worker/index.js';
import { installUpdates } from '/dist/update/worker/index.js';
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
    if (!path.startsWith('/dist/')) return null;
    const file = join(DIST, normalize(path.slice('/dist'.length)));
    return ['text/javascript', await readFile(file, 'utf8')];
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
