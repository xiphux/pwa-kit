import {
  createCipheriv,
  createECDH,
  type ECDH,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import type { SubscriptionJson } from '../../shared/subscription.js';

/** The size that every push service has to accept (RFC 8291, section 4). */
const RECORD_BYTES = 4096;
/** Salt 16, record size 4, key length 1, public key 65. */
const HEADER_BYTES = 86;
const TAG_BYTES = 16;
/** Marks the last record. */
const DELIMITER = Buffer.from([2]);

/** What fits one record after its header, tag and delimiter. */
export const MAX_PAYLOAD_BYTES =
  RECORD_BYTES - HEADER_BYTES - TAG_BYTES - DELIMITER.length;

/** Fixed only to reproduce a known message. Both must be new for each one sent. */
export interface EncryptionSeed {
  salt: Buffer;
  sender: ECDH;
}

/** A payload encrypted for one subscription: a single aes128gcm record (RFC 8188, 8291). */
export function encryptPayload(
  payload: string,
  { keys }: SubscriptionJson,
  { salt, sender }: EncryptionSeed = newSeed(),
): Buffer<ArrayBuffer> {
  const receiverKey = Buffer.from(keys.p256dh, 'base64url');
  const senderKey = sender.getPublicKey();
  const secret = hkdf(
    sender.computeSecret(receiverKey),
    Buffer.from(keys.auth, 'base64url'),
    Buffer.concat([Buffer.from('WebPush: info\0'), receiverKey, senderKey]),
    32,
  );
  const cipher = createCipheriv(
    'aes-128-gcm',
    hkdf(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
    hkdf(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  const sizes = Buffer.alloc(5);
  sizes.writeUInt32BE(RECORD_BYTES, 0);
  sizes.writeUInt8(senderKey.length, 4);
  return Buffer.concat([
    salt,
    sizes,
    senderKey,
    cipher.update(payload, 'utf8'),
    cipher.update(DELIMITER),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

function newSeed(): EncryptionSeed {
  const sender = createECDH('prime256v1');
  sender.generateKeys();
  return { salt: randomBytes(16), sender };
}

function hkdf(key: Buffer, salt: Buffer, info: Buffer, length: number): Buffer {
  return Buffer.from(hkdfSync('sha256', key, salt, info, length));
}
