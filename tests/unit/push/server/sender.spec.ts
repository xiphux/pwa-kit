import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createPushSender,
  generateVapidKeys,
  MAX_PAYLOAD_BYTES,
  type PushSenderOptions,
} from '../../../../src/push/server/index.ts';
import { browserSubscription } from './fixtures.ts';

/** A push service on this machine. The sender's fetch is pointed at it. */
let server: Server;
let respond: Parameters<typeof createServer>[1];
let received: {
  method?: string;
  url?: string;
  headers: NodeJS.Dict<string | string[]>;
  body: Buffer;
}[];
const asked: string[] = [];

beforeEach(async () => {
  received = [];
  asked.length = 0;
  respond = (_request, response) => response.writeHead(201).end();
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { method, url, headers } = request;
    received.push({ method, url, headers, body: Buffer.concat(chunks) });
    respond?.(request, response);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

const vapid = { ...generateVapidKeys(), subject: 'mailto:push@example.com' };

function sender(options: Partial<PushSenderOptions> = {}) {
  const { port } = server.address() as AddressInfo;
  return createPushSender({
    vapid,
    fetch: (url, init) => {
      asked.push(String(url));
      const { pathname } = new URL(String(url));
      return fetch(`http://127.0.0.1:${port}${pathname}`, init);
    },
    ...options,
  });
}
const answer = (
  status: number,
  body = '',
  headers: Record<string, string> = {},
) => {
  respond = (_request, response) =>
    response.writeHead(status, headers).end(body);
};

it('posts an encrypted message that lasts hours and is urgent', async () => {
  const result = await sender().send(browserSubscription(), 'a secret');
  expect(result).toEqual({ outcome: 'sent', status: 201 });
  expect(asked).toEqual(['https://web.push.apple.com/abc']);
  const [request] = received;
  expect(request).toMatchObject({
    method: 'POST',
    url: '/abc',
    headers: {
      ttl: '14400',
      urgency: 'high',
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      authorization: expect.stringMatching(/^vapid t=.+, k=.+$/),
    },
  });
  expect(request?.body.includes('a secret')).toBe(false);
});

it('takes a lifetime and an urgency', async () => {
  const options = { ttlSeconds: 0, urgency: 'low' } as const;
  await sender().send(browserSubscription(), 'x', options);
  expect(received[0]?.headers).toMatchObject({ ttl: '0', urgency: 'low' });
});

describe('sorts answers', () => {
  it.each([
    [200, 'sent'],
    [202, 'sent'],
    [404, 'gone'],
    [410, 'gone'],
    [408, 'retry'],
    [429, 'retry'],
    [500, 'retry'],
    [503, 'retry'],
    [400, 'rejected'],
    [401, 'rejected'],
    [403, 'rejected'],
    [413, 'rejected'],
  ])('%i is %s', async (status, outcome) => {
    answer(status);
    const result = await sender().send(browserSubscription(), 'x');
    expect(result).toMatchObject({ outcome, status });
  });

  it('with how long the push service wants to be left alone', async () => {
    answer(429, '', { 'Retry-After': '30' });
    const result = await sender().send(browserSubscription(), 'x');
    expect(result).toMatchObject({ outcome: 'retry', retryAfterMs: 30_000 });
  });

  it('with a short, printable reason', async () => {
    answer(400, `{"reason":\n"BadJwtToken"}\x1b[31m${'x'.repeat(5000)}`);
    const result = await sender().send(browserSubscription(), 'x');
    const detail = 'detail' in result ? result.detail : '';
    expect(detail).toMatch(/^\{"reason": "BadJwtToken"\} \[31mx+$/);
    expect(detail).toHaveLength(200);
  });
});

it('does not follow a redirect', async () => {
  answer(307, '', { Location: '/elsewhere' });
  const result = await sender().send(browserSubscription(), 'x');
  expect(result).toMatchObject({ outcome: 'rejected', status: 307 });
  expect(received).toHaveLength(1);
});

it('gives up on a push service that does not answer', async () => {
  respond = () => {};
  const push = sender({ timeoutMs: 50 });
  const result = await push.send(browserSubscription(), 'x');
  expect(result).toMatchObject({ outcome: 'retry' });
});

it('gives up on an answer that never ends', async () => {
  respond = (_request, response) => response.writeHead(500).flushHeaders();
  const push = sender({ timeoutMs: 100 });
  const result = await push.send(browserSubscription(), 'x');
  expect(result).toMatchObject({ outcome: 'retry', status: 500, detail: '' });
});

it.each([201, 410, 503])(
  'keeps the connection when the body of a %i ends late',
  async (status) => {
    let connections = 0;
    server.on('connection', () => connections++);
    respond = (_request, response) => {
      response.writeHead(status).flushHeaders();
      setTimeout(() => response.end('late'), 10);
    };
    const push = sender();
    for (let i = 0; i < 3; i++) {
      const result = await push.send(browserSubscription(), 'x');
      expect(result).toMatchObject({ status });
      // Node has the connection back a moment after the body's end.
      await new Promise((done) => setTimeout(done, 10));
    }
    expect(connections).toBe(1);
  },
);

it('keeps the outcome when the body breaks off', async () => {
  respond = (request, response) => {
    response.writeHead(201).write('start');
    setTimeout(() => request.socket.destroy(), 10);
  };
  const result = await sender().send(browserSubscription(), 'x');
  expect(result).toEqual({ outcome: 'sent', status: 201 });
});

it('reads only the start of a body that is too long', async () => {
  respond = (_request, response) =>
    response.writeHead(400).write('x'.repeat(100_000));
  const result = await sender().send(browserSubscription(), 'x');
  expect(result).toMatchObject({ outcome: 'rejected', status: 400 });
});

it('can try again after a broken connection, without naming the endpoint', async () => {
  respond = (request) => request.socket.destroy();
  const result = await sender().send(browserSubscription(), 'x');
  expect(result).toMatchObject({
    outcome: 'retry',
    detail: expect.not.stringContaining('abc'),
  });
});

it("keeps the endpoint's token out of the reason", async () => {
  const token = 'x'.repeat(40);
  const endpoint = `https://wns2.notify.windows.com/w/?token=${token}`;
  answer(400, `Bad request: /w/?token=${token}`);
  const result = await sender().send(browserSubscription(endpoint), 'x');
  expect(result).toMatchObject({ detail: 'Bad request: /w/?token=[endpoint]' });
});

it('does not reject for a payload that is not a string', async () => {
  const result = await sender().send(browserSubscription(), undefined as never);
  expect(result).toEqual({
    outcome: 'rejected',
    detail: 'payload-not-a-string',
  });
});

it('sends nothing that cannot arrive', async () => {
  const push = sender();
  const send = push.send;
  const large = 'x'.repeat(MAX_PAYLOAD_BYTES);
  expect(await send(browserSubscription(), large)).toMatchObject({
    outcome: 'sent',
  });
  expect(await send(browserSubscription(), `${large}x`)).toEqual({
    outcome: 'rejected',
    detail: 'payload-too-large',
  });
  const internal = browserSubscription('https://10.0.0.1/x');
  expect(await send(internal, 'x')).toEqual({
    outcome: 'rejected',
    detail: 'unknown-push-service',
  });
  expect(received).toHaveLength(1);
});

it('sends to the extra hosts, and refuses a malformed one at the start', async () => {
  const push = sender({ extraHosts: ['push.example.org'] });
  const own = browserSubscription('https://push.example.org/x');
  expect(await push.send(own, 'x')).toMatchObject({ outcome: 'sent' });
  expect(() => sender({ extraHosts: ['https://example.org'] })).toThrow();
});

it('gives the public key that pages need', () => {
  expect(sender().publicKey).toBe(vapid.publicKey);
});
