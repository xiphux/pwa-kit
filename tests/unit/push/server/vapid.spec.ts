import { createPublicKey, verify } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  createVapid,
  generateVapidKeys,
} from '../../../../src/push/server/vapid.ts';

const HOUR_MS = 60 * 60 * 1000;
const keys = generateVapidKeys();
const subject = 'mailto:push@example.com';
const endpoint = new URL('https://web.push.apple.com/secret-path');

function read(header: string) {
  const [, token = '', key] = /^vapid t=([^,]+), k=(.+)$/.exec(header) ?? [];
  const [head = '', claims = '', signature = ''] = token.split('.');
  const point = Buffer.from(keys.publicKey, 'base64url');
  const valid = verify(
    'sha256',
    Buffer.from(`${head}.${claims}`),
    {
      key: createPublicKey({
        format: 'jwk',
        key: {
          kty: 'EC',
          crv: 'P-256',
          x: point.subarray(1, 33).toString('base64url'),
          y: point.subarray(33).toString('base64url'),
        },
      }),
      dsaEncoding: 'ieee-p1363',
    },
    Buffer.from(signature, 'base64url'),
  );
  const json = (part: string) =>
    JSON.parse(Buffer.from(part, 'base64url').toString());
  return { key, valid, head: json(head), claims: json(claims) };
}

it('signs a token for the push service, with no trace of the endpoint path', () => {
  const now = Date.UTC(2027, 0, 1);
  const { key, valid, head, claims } = read(
    createVapid({ ...keys, subject }, () => now)(endpoint),
  );
  expect(valid).toBe(true);
  expect(key).toBe(keys.publicKey);
  expect(head).toEqual({ typ: 'JWT', alg: 'ES256' });
  expect(claims).toEqual({
    aud: 'https://web.push.apple.com',
    exp: now / 1000 + 12 * 60 * 60,
    sub: subject,
  });
});

it('reuses a token for 11 hours, for each push service', () => {
  let now = 0;
  const authorize = createVapid({ ...keys, subject }, () => now);
  const first = authorize(endpoint);
  const other = new URL('https://fcm.googleapis.com/fcm/send/x');
  expect(read(authorize(other)).claims.aud).toBe('https://fcm.googleapis.com');
  now = 11 * HOUR_MS - 1;
  expect(authorize(endpoint)).toBe(first);
  now = 11 * HOUR_MS;
  expect(authorize(endpoint)).not.toBe(first);
});

it('generates keys of full length, whatever their leading bytes', () => {
  for (let i = 0; i < 600; i++) {
    const { publicKey, privateKey } = generateVapidKeys();
    expect(Buffer.from(publicKey, 'base64url')).toHaveLength(65);
    expect(Buffer.from(privateKey, 'base64url')).toHaveLength(32);
  }
});

it.each([
  ['a pair', { privateKey: generateVapidKeys().privateKey }],
  ['P-256 point', { publicKey: 'AAAA' }],
  ['32 bytes', { privateKey: 'AAAA' }],
  ['P-256 key', { privateKey: Buffer.alloc(32).toString('base64url') }],
  ['subject', { subject: 'push@example.com' }],
  ['subject', { subject: 'mailto:<push@example.com>' }],
  ['subject', { subject: 'http://example.com' }],
])('refuses keys or a subject that are not %s', (message, wrong) => {
  const options = { ...keys, subject, ...wrong };
  expect(() => createVapid(options, Date.now)).toThrow(message);
});

it('does not put the private key in an error', () => {
  const { privateKey } = generateVapidKeys();
  try {
    createVapid({ ...keys, privateKey, subject }, Date.now);
    expect.unreachable();
  } catch (error) {
    expect(String(error)).not.toContain(privateKey);
  }
});

it('accepts an https: subject', () => {
  const options = { ...keys, subject: 'https://example.com/contact' };
  expect(() => createVapid(options, Date.now)).not.toThrow();
});

it.each([
  ['padding', (key: string) => `${key}=`],
  ['quotes', (key: string) => `"${key}"`],
  ['a line break', (key: string) => `${key.slice(0, 9)}\n${key.slice(9)}`],
])('names a key with %s', (_what, spoil) => {
  const publicKey = spoil(keys.publicKey);
  const privateKey = spoil(keys.privateKey);
  expect(() => createVapid({ ...keys, subject, publicKey }, Date.now)).toThrow(
    'The VAPID public key is not unpadded base64url',
  );
  expect(() => createVapid({ ...keys, subject, privateKey }, Date.now)).toThrow(
    'The VAPID private key is not unpadded base64url',
  );
});

it.each(['public', 'private'])('names a missing %s key', (name) => {
  const unset = { ...keys, subject, [`${name}Key`]: undefined };
  expect(() => createVapid(unset, Date.now)).toThrow(
    `The VAPID ${name} key is missing`,
  );
});
