import {
  createDecipheriv,
  createECDH,
  createHmac,
  randomBytes,
} from 'node:crypto';
import { expect, it } from 'vitest';
import {
  encryptPayload,
  MAX_PAYLOAD_BYTES,
} from '../../../../src/push/server/encrypt.ts';

const bytes = (text: string) => Buffer.from(text, 'base64url');
const hmac = (key: Buffer, data: Buffer) =>
  createHmac('sha256', key).update(data).digest();

/** The receiving side of RFC 8291, with HKDF spelled out so as to share nothing with the sender. */
function decrypt(
  body: Buffer,
  receiver: ReturnType<typeof createECDH>,
  auth: Buffer,
): string {
  const salt = body.subarray(0, 16);
  const senderKey = body.subarray(21, 86);
  const info = Buffer.concat([
    Buffer.from('WebPush: info\0'),
    receiver.getPublicKey(),
    senderKey,
    Buffer.from([1]),
  ]);
  const secret = hmac(hmac(auth, receiver.computeSecret(senderKey)), info);
  const prk = hmac(salt, secret);
  const key = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01'));
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01'));
  const open = createDecipheriv(
    'aes-128-gcm',
    key.subarray(0, 16),
    nonce.subarray(0, 12),
  );
  open.setAuthTag(body.subarray(-16));
  const padded = Buffer.concat([
    open.update(body.subarray(86, -16)),
    open.final(),
  ]);
  expect(padded.at(-1)).toBe(2);
  return padded.subarray(0, -1).toString();
}

it("produces RFC 8291's example", () => {
  const sender = createECDH('prime256v1');
  sender.setPrivateKey(bytes('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'));
  const body = encryptPayload(
    'When I grow up, I want to be a watermelon',
    {
      endpoint: '',
      keys: {
        p256dh:
          'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg', // Printed in the RFC. gitleaks:allow
      },
    },
    { salt: bytes('DGv6ra1nlYgDCS1FRnbzlw'), sender },
  );
  expect(body.toString('base64url')).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

it('can be read by the receiver, and is different each time', () => {
  const receiver = createECDH('prime256v1');
  receiver.generateKeys();
  const auth = randomBytes(16);
  const subscription = {
    endpoint: '',
    keys: {
      p256dh: receiver.getPublicKey('base64url'),
      auth: auth.toString('base64url'),
    },
  };
  const payloads = ['', 'Grüße 👋', 'x'.repeat(MAX_PAYLOAD_BYTES)];
  for (const payload of payloads) {
    const first = encryptPayload(payload, subscription);
    expect(decrypt(first, receiver, auth)).toBe(payload);
    expect(encryptPayload(payload, subscription).equals(first)).toBe(false);
  }
});

it('fills one 4096-byte record with the largest payload', () => {
  const receiver = createECDH('prime256v1');
  receiver.generateKeys();
  const keys = {
    p256dh: receiver.getPublicKey('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
  expect(MAX_PAYLOAD_BYTES).toBe(3993);
  const body = encryptPayload('x'.repeat(MAX_PAYLOAD_BYTES), {
    endpoint: '',
    keys,
  });
  expect(body).toHaveLength(4096);
});
