const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * How long to wait before trying again: a minute after the first failure,
 * doubling to an hour, or longer if the push service asked for it.
 */
export function retryDelayMs(failures: number, retryAfterMs = 0): number {
  const backoff = MINUTE_MS * 2 ** Math.max(0, failures - 1);
  return Math.max(Math.min(backoff, HOUR_MS), retryAfterMs);
}

/** A Retry-After header, in seconds or as a date, as ms from now: a day at most. */
export function parseRetryAfter(
  header: string | null,
  now: number,
): number | undefined {
  if (!header) return undefined;
  const ms = /^\d+$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - now;
  return Number.isNaN(ms) ? undefined : Math.min(Math.max(ms, 0), DAY_MS);
}
