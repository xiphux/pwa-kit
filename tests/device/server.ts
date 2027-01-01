/**
 * A page for the checks that only a real iPhone can make. README.md lists them
 * and says how to run it. Not published. Its keys and subscriptions are kept in
 * state.local.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join, normalize } from 'node:path';
import type {
  SubscriptionJson,
  VapidKeys,
} from '../../src/push/server/index.js';

const PORT = 8099;
const DIST = join(import.meta.dirname, '../../dist');
const STATE = join(import.meta.dirname, 'state.local');

const {
  createPushSender,
  generateVapidKeys,
  parseSubscription,
}: typeof import('../../src/push/server/index.js') = await import(
  join(DIST, 'push/server/index.js')
);

interface State {
  vapid: VapidKeys;
  subscriptions: SubscriptionJson[];
  build: number;
}
const state: State = existsSync(STATE)
  ? JSON.parse(readFileSync(STATE, 'utf8'))
  : { vapid: generateVapidKeys(), subscriptions: [], build: 1 };
const keep = () => writeFileSync(STATE, JSON.stringify(state), { mode: 0o600 });
keep();

const forget = (endpoint: unknown) => {
  state.subscriptions = state.subscriptions.filter(
    (known) => known.endpoint !== endpoint,
  );
};

/** Enough of an endpoint to tell two apart in a log. */
const tail = (endpoint: unknown) =>
  typeof endpoint === 'string' ? endpoint.slice(-6) : 'nothing';

async function sendToAll(message: object): Promise<string[]> {
  const sender = createPushSender({
    vapid: { ...state.vapid, subject: 'https://github.com/xiphux/pwa-kit' },
  });
  return Promise.all(
    state.subscriptions.map(async (subscription) => {
      const result = await sender.send(subscription, JSON.stringify(message));
      if (result.outcome === 'gone') forget(subscription.endpoint);
      return `${tail(subscription.endpoint)}: ${JSON.stringify(result)}`;
    }),
  );
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const message = (n: number) => ({
  title: `Push ${n}`,
  body: `Sent ${new Date().toLocaleTimeString()}. Opens page ${n}.`,
  url: `/#/page-${n}`,
});

/** Answers are shown in the page's log. */
const actions: Record<string, (body: Record<string, unknown>) => unknown> = {
  key: () => state.vapid.publicKey,
  save({ subscription, replaces }) {
    const parsed = parseSubscription(subscription);
    if (!parsed.ok) throw new Error(parsed.reason);
    const before = state.subscriptions.length;
    forget(replaces);
    forget(parsed.subscription.endpoint);
    state.subscriptions.push(parsed.subscription);
    console.log(
      `save ${tail(parsed.subscription.endpoint)}, replaces ${tail(replaces)}: ${before} rows before, ${state.subscriptions.length} now`,
    );
  },
  remove: ({ endpoint }) => forget(endpoint),
  send: () => sendToAll(message(1)),
  async sendLater({ seconds }) {
    const due = new Date(Date.now() + Number(seconds) * 1000);
    console.log(`queued for ${due.toLocaleTimeString()}`);
    await wait(Number(seconds) * 1000);
    const results = await sendToAll(message(2));
    console.log(`${new Date().toLocaleTimeString()} ${results.join('\n')}`);
    return results;
  },
  async handled() {
    for (let i = 0; i < 9; i++) {
      await sendToAll({ handled: true });
      await wait(3000);
    }
    return sendToAll({ handled: true });
  },
  newKey() {
    state.vapid = generateVapidKeys();
  },
  newBuild: () => ++state.build,
};

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<link rel="manifest" href="/manifest.webmanifest"><title>pwa-kit</title>
<style>body{font:17px system-ui;margin:3rem 1rem}button{font:inherit;margin:.3rem;padding:.6rem}pre{white-space:pre-wrap}</style>
<h1 id="where"></h1><div id="buttons"></div><pre id="log"></pre>
<script type="module" src="/page.js"></script>`;

const page = () => `
import { createPushClient, onNotificationTap, pushSupport } from '/dist/push/browser/index.js';
import { registerWorker, watchForUpdates } from '/dist/update/browser/index.js';
const log = (...parts) => { document.querySelector('#log').textContent = new Date().toLocaleTimeString() + ' ' + parts.map((p) => typeof p === 'string' ? p : JSON.stringify(p, (_, v) => v instanceof Error ? String(v) : v)).join(' ') + '\\n' + document.querySelector('#log').textContent; };
const call = async (name, body = {}) => {
  const response = await fetch('/do/' + name, { method: 'POST', body: JSON.stringify(body) });
  const answer = await response.json();
  if (!response.ok) throw new Error(answer);
  return answer;
};
const where = () => { document.querySelector('#where').textContent = 'Build ${state.build}, ' + (location.hash || 'start'); };
addEventListener('hashchange', where); where();
onNotificationTap((url) => { log('tap', url); location.href = url; });
const push = createPushClient({
  publicKey: () => call('key'),
  save: (subscription, { replaces }) => call('save', { subscription, replaces }),
  remove: (endpoint) => call('remove', { endpoint }),
});
const updates = registerWorker('/sw.js', { build: '${state.build}', registration: { type: 'module' }, onError: (e) => log('worker', e), onUpdate: () => log('UPDATE READY: press Activate') });
watchForUpdates(() => { log('checking for an update'); return updates.check(); });
const buttons = {
  Subscribe: () => push.subscribe(), Status: () => push.status(), Unsubscribe: () => push.unsubscribe(),
  'Send now': () => call('send'), 'Send in 15 s': () => call('sendLater', { seconds: 15 }), 'Send in 1 h': () => call('sendLater', { seconds: 3600 }),
  '10 handled pushes (30 s)': () => call('handled'), 'New VAPID key': () => call('newKey'),
  'New build': () => call('newBuild'), 'Check for update': () => updates.check(), Activate: () => updates.activate(),
};
for (const [name, run] of Object.entries(buttons)) {
  const button = document.createElement('button');
  button.textContent = name;
  button.onclick = () => run().then((r) => log(name, r ?? 'done'), (e) => log(name, 'failed', e));
  document.querySelector('#buttons').append(button);
}
log('support', pushSupport());
// Stands for the app's own record that notifications are on.
const registration = await navigator.serviceWorker.getRegistration();
const found = await registration?.pushManager.getSubscription();
const used = found?.options?.applicationServerKey;
log('the browser has', found ? { endpoint: found.endpoint.slice(-6), key: used ? btoa(String.fromCharCode(...new Uint8Array(used))).slice(0, 8) : 'hidden' } : 'no subscription');
const status = await push.status();
log('status', status);
if (status.permission === 'granted') log('repair', await push.repair(true));`;

const worker = () => `
import { installPush } from '/dist/push/worker/index.js';
import { installUpdates } from '/dist/update/worker/index.js';
installUpdates(self, { build: '${state.build}' });
installPush(self, {
  fallback: { title: 'pwa-kit' },
  notification: (payload) => payload.handled ? 'handled' : { title: payload.title, url: payload.url, options: { body: payload.body } },
});`;

const MANIFEST = JSON.stringify({
  name: 'pwa-kit',
  start_url: '/',
  display: 'standalone',
  icons: [],
});

async function respond(
  request: IncomingMessage,
): Promise<[type: string, body: string]> {
  const { pathname } = new URL(request.url ?? '/', 'http://device');
  if (pathname === '/') return ['text/html', PAGE];
  if (pathname === '/page.js') return ['text/javascript', page()];
  if (pathname === '/sw.js') return ['text/javascript', worker()];
  if (pathname === '/manifest.webmanifest') {
    return ['application/manifest+json', MANIFEST];
  }
  if (pathname.startsWith('/dist/')) {
    const file = join(DIST, normalize(pathname.slice('/dist'.length)));
    return ['text/javascript', await readFile(file, 'utf8')];
  }
  const name = pathname.replace('/do/', '');
  const action = Object.hasOwn(actions, name) ? actions[name] : undefined;
  if (!action || request.method !== 'POST') throw new Error('No such thing');
  let body = '';
  for await (const chunk of request) body += chunk;
  const answer = await action(JSON.parse(body));
  keep();
  return ['application/json', JSON.stringify(answer ?? null)];
}

createServer(async (request, response) => {
  try {
    const [type, body] = await respond(request);
    response.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-cache',
    });
    response.end(body);
  } catch (error) {
    response.writeHead(400, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(String(error)));
  }
}).listen(PORT, '0.0.0.0', () => {
  for (const { address, family } of Object.values(networkInterfaces()).flatMap(
    (addresses) => addresses ?? [],
  )) {
    if (family === 'IPv4') console.log(`http://${address}:${PORT}`);
  }
});
