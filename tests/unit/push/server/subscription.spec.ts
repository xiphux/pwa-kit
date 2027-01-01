import { describe, expect, it } from 'vitest';
import {
  checkExtraHosts,
  parseSubscription,
} from '../../../../src/push/server/subscription.ts';
import { browserSubscription } from './fixtures.ts';

const reasonFor = (endpoint: string, extraHosts?: string[]) => {
  const parsed = parseSubscription(browserSubscription(endpoint), {
    extraHosts,
  });
  return parsed.ok ? 'ok' : parsed.reason;
};

it.each([
  'https://fcm.googleapis.com/fcm/send/abc:def',
  'https://jmt17.google.com/fcm/send/abc:def',
  'https://web.push.apple.com/QGuh',
  'https://updates.push.services.mozilla.com/wpush/v2/gAAA',
  'https://wns2-by3p.notify.windows.com/w/?token=a%2fb',
])('accepts %s', (endpoint) => {
  expect(reasonFor(endpoint)).toBe('ok');
});

it.each([
  'http://fcm.googleapis.com/x',
  'https://fcm.googleapis.com:8443/x',
  'https://user@fcm.googleapis.com/x',
  'https://user:pass@fcm.googleapis.com/x',
  'https://fcm.googleapis.com./x',
  'https://fcm.googleapis.com.example.org/x',
  'https://evilfcm.googleapis.com/x',
  'https://google.com/x',
  'https://x.jmt17.google.com/x',
  'https://evilpush.apple.com/x',
  'https://push.apple.com.example.org/x',
  'https://example.org/?web.push.apple.com',
  'https://example.org/#.push.apple.com',
  'https://example.org\\@web.push.apple.com/x',
  'https://169.254.169.254/latest/meta-data',
  'https://127.0.0.1/x',
  'https://[::1]/x',
  'https://localhost/x',
  'file:///etc/passwd',
  `https://web.push.apple.com/${'x'.repeat(1024)}`,
])('refuses %s', (endpoint) => {
  expect(reasonFor(endpoint)).toBe('unknown-push-service');
});

it.each([
  null,
  undefined,
  'https://web.push.apple.com/x',
  {},
  { endpoint: 5 },
  { endpoint: 'not a url' },
])('calls %j malformed', (value) => {
  expect(parseSubscription(value)).toEqual({ ok: false, reason: 'malformed' });
});

describe('extraHosts', () => {
  it('adds a host, or every name under one', () => {
    const hosts = ['push.example.org', '*.Example.net'];
    expect(reasonFor('https://push.example.org/x', hosts)).toBe('ok');
    expect(reasonFor('https://a.b.example.net/x', hosts)).toBe('ok');
    const refused = 'unknown-push-service';
    expect(reasonFor('https://a.push.example.org/x', hosts)).toBe(refused);
    expect(reasonFor('https://example.net/x', hosts)).toBe(refused);
    expect(reasonFor('https://push.example.org:444/x', hosts)).toBe(refused);
  });

  it.each(['https://example.org', 'example.org/x', '*', '', 'a b', '*.*.org'])(
    'refuses %j as a host',
    (host) => {
      expect(() => checkExtraHosts([host])).toThrow('Not a host name');
    },
  );
});

it('returns the known fields, and the endpoint as it was sent', () => {
  const sent = browserSubscription('https://FCM.googleapis.com/x');
  const extra = { ...sent, expirationTime: null, admin: true };
  const parsed = parseSubscription(extra);
  expect(parsed).toEqual({ ok: true, subscription: sent });
});

it('refuses keys of the wrong size, or off the curve', () => {
  const { endpoint, keys } = browserSubscription();
  const offCurve = Buffer.alloc(65, 7);
  offCurve[0] = 4;
  for (const wrong of [
    undefined,
    null,
    {},
    { ...keys, auth: 'AAAA' },
    { ...keys, auth: 5 },
    { ...keys, p256dh: keys.p256dh.slice(0, 40) },
    { ...keys, p256dh: offCurve.toString('base64url') },
  ]) {
    expect(parseSubscription({ endpoint, keys: wrong })).toEqual({
      ok: false,
      reason: 'bad-keys',
    });
  }
});
