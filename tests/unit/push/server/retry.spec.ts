import { expect, it } from 'vitest';
import {
  parseRetryAfter,
  retryDelayMs,
} from '../../../../src/push/server/retry.ts';

const MINUTE = 60_000;

it('doubles from a minute to an hour', () => {
  const delays = [1, 2, 3, 6, 7, 5000].map((n) => retryDelayMs(n) / MINUTE);
  expect(delays).toEqual([1, 2, 4, 32, 60, 60]);
  expect(retryDelayMs(0)).toBe(MINUTE);
});

it('waits longer if the push service asked for it, and never less', () => {
  expect(retryDelayMs(1, 5 * MINUTE)).toBe(5 * MINUTE);
  expect(retryDelayMs(7, 2 * 60 * MINUTE)).toBe(120 * MINUTE);
  expect(retryDelayMs(3, 1)).toBe(4 * MINUTE);
});

it('reads Retry-After as seconds or a date', () => {
  const now = Date.UTC(2027, 0, 1);
  expect(parseRetryAfter('120', now)).toBe(120_000);
  const date = new Date(now + 90_000).toUTCString();
  expect(parseRetryAfter(date, now)).toBe(90_000);
  expect(parseRetryAfter(new Date(0).toUTCString(), now)).toBe(0);
  expect(parseRetryAfter('99999999999', now)).toBe(24 * 60 * MINUTE);
  expect(parseRetryAfter('soon', now)).toBeUndefined();
  expect(parseRetryAfter(null, now)).toBeUndefined();
});
