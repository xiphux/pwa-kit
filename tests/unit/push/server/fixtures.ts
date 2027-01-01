import { createECDH, randomBytes } from 'node:crypto';

/** A subscription as a browser posts it. */
export function browserSubscription(
  endpoint = 'https://web.push.apple.com/abc',
) {
  const receiver = createECDH('prime256v1');
  receiver.generateKeys();
  return {
    endpoint,
    keys: {
      p256dh: receiver.getPublicKey('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  };
}
