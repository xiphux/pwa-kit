import {
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
} from 'node:crypto';

export interface VapidKeys {
  /** A 65-byte uncompressed P-256 point, base64url. */
  publicKey: string;
  /** 32 bytes, base64url. */
  privateKey: string;
}

const HOUR_MS = 60 * 60 * 1000;
/** Apple refuses a token valid for over a day, and wants a new one at most hourly. */
const TOKEN_LIFETIME_MS = 12 * HOUR_MS;
const TOKEN_REUSE_MS = 11 * HOUR_MS;
const MAX_CACHED_TOKENS = 100;

/** Make the pair once: a new one invalidates every subscription. */
export function generateVapidKeys(): VapidKeys {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  // JWK pads each number to 32 bytes. ECDH.getPrivateKey() drops leading zeros.
  const { x, y, d } = privateKey.export({ format: 'jwk' });
  if (!x || !y || !d) throw new Error('The generated key has no coordinates');
  const point = [Buffer.from([4]), ...[x, y].map(decode)];
  return {
    publicKey: Buffer.concat(point).toString('base64url'),
    privateKey: d,
  };
}

/** Makes the Authorization header for an endpoint (RFC 8292). */
export type Authorize = (endpoint: URL) => string;

/** Throws if the keys are not a pair, or the subject is not a mailto: or https: URL. */
export function createVapid(
  { publicKey, privateKey, subject }: VapidKeys & { subject: string },
  now: () => number,
): Authorize {
  const key = signingKey(publicKey, privateKey);
  checkSubject(subject);
  const tokens = new Map<string, { value: string; madeAt: number }>();

  return ({ origin }) => {
    const cached = tokens.get(origin);
    if (cached && now() - cached.madeAt < TOKEN_REUSE_MS) return cached.value;
    const claims = {
      aud: origin,
      exp: Math.floor((now() + TOKEN_LIFETIME_MS) / 1000),
      sub: subject,
    };
    const value = `vapid t=${signToken(claims, key)}, k=${publicKey}`;
    if (tokens.size >= MAX_CACHED_TOKENS) tokens.clear();
    tokens.set(origin, { value, madeAt: now() });
    return value;
  };
}

function signToken(claims: object, key: KeyObject): string {
  const encode = (part: object) =>
    Buffer.from(JSON.stringify(part)).toString('base64url');
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode(claims)}`;
  const signature = sign('sha256', Buffer.from(unsigned), {
    key,
    dsaEncoding: 'ieee-p1363',
  });
  return `${unsigned}.${signature.toString('base64url')}`;
}

function signingKey(publicKey: string, privateKey: string): KeyObject {
  // Node skips characters that are not base64url, and a browser does not.
  const keys = { public: publicKey, private: privateKey };
  for (const [name, key] of Object.entries(keys)) {
    if (typeof key !== 'string') {
      throw new TypeError(`The VAPID ${name} key is missing`);
    }
    if (decode(key).toString('base64url') !== key) {
      throw new TypeError(`The VAPID ${name} key is not unpadded base64url`);
    }
  }
  const point = decode(publicKey);
  const secret = decode(privateKey);
  if (point.length !== 65 || point[0] !== 4) {
    throw new TypeError('The VAPID public key is not a P-256 point');
  }
  if (secret.length !== 32) {
    throw new TypeError('The VAPID private key is not 32 bytes');
  }
  if (!derivePublicKey(secret).equals(point)) {
    throw new TypeError('The VAPID keys are not a pair');
  }
  return createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
      d: secret.toString('base64url'),
    },
  });
}

function derivePublicKey(secret: Buffer): Buffer {
  const ecdh = createECDH('prime256v1');
  try {
    ecdh.setPrivateKey(secret);
  } catch {
    throw new TypeError('The VAPID private key is not a P-256 key');
  }
  return ecdh.getPublicKey();
}

function checkSubject(subject: string): void {
  if (/^mailto:[^\s@<>]+@[^\s@<>]+$/.test(subject)) return;
  if (URL.parse(subject)?.protocol === 'https:') return;
  throw new TypeError('The VAPID subject must be a mailto: or https: URL');
}

const decode = (text: string) => Buffer.from(text, 'base64url');
