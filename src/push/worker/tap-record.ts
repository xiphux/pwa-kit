import { isTap, type Tap, tapCache } from '../../shared/protocol.js';

/** Cache keys are URLs. This one is never fetched, and `.invalid` never resolves. */
const KEY = 'https://pwa-kit.invalid/tap';
const VERSION = 1;
/** Longer than any cold launch, and far shorter than "the next time the app is opened". */
const MAX_AGE_MS = 5 * 60 * 1000;

interface StoredTap extends Tap {
  v: typeof VERSION;
  /** Epoch ms. */
  at: number;
}

/**
 * The last tapped notification's target, for a page that was not running when
 * it was tapped. In Cache Storage, since the worker can be stopped between the
 * tap and the page's question.
 */
export interface TapRecord {
  /** Never rejects. */
  write(tap: Tap): Promise<void>;
  /** Take the tap, which is then gone. Waits for a write in progress. Never rejects. */
  claim(): Promise<Tap | null>;
}

export function createTapRecord(
  storage: CacheStorage,
  scope: string,
): TapRecord {
  const name = tapCache(scope);
  let writing: Promise<void> = Promise.resolve();

  async function put(tap: Tap) {
    const record: StoredTap = { v: VERSION, ...tap, at: Date.now() };
    const cache = await storage.open(name);
    await cache.put(KEY, new Response(JSON.stringify(record)));
  }

  async function take(): Promise<Tap | null> {
    await writing;
    const cache = await storage.open(name);
    const found = await cache.match(KEY);
    if (!found) return null;
    // Read before deleting, in case a browser drops the body with the entry.
    const record: unknown = await found.json();
    const wasOurs = await cache.delete(KEY);
    if (!wasOurs || !isCurrent(record)) return null;
    return { id: record.id, url: record.url };
  }

  return {
    write(tap) {
      writing = put(tap).catch(() => {});
      return writing;
    },
    claim: () => take().catch(() => null),
  };
}

function isCurrent(value: unknown): value is StoredTap {
  const { v, at } = (value ?? {}) as Partial<StoredTap>;
  if (v !== VERSION || typeof at !== 'number' || !isTap(value)) return false;
  const age = Date.now() - at;
  return age >= 0 && age <= MAX_AGE_MS;
}
