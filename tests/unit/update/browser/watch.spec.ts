// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watchForUpdates } from '../../../../src/update/browser/index.ts';

const HOUR = 60 * 60 * 1000;
let visibility: DocumentVisibilityState;
let stop = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility,
  );
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const show = (state: DocumentVisibilityState = 'visible') => {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
};
const pageShow = (persisted: boolean) =>
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
const settle = () => vi.advanceTimersByTimeAsync(0);

it('checks when shown or restored, and not when hidden or first loaded', async () => {
  const check = vi.fn();
  stop = watchForUpdates(check);
  show('hidden');
  pageShow(false);
  expect(check).not.toHaveBeenCalled();
  show();
  await settle();
  pageShow(true);
  expect(check).toHaveBeenCalledTimes(2);
});

it('checks every hour while visible', async () => {
  const check = vi.fn();
  stop = watchForUpdates(check);
  await vi.advanceTimersByTimeAsync(2 * HOUR);
  expect(check).toHaveBeenCalledTimes(2);
  visibility = 'hidden';
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(check).toHaveBeenCalledTimes(2);
});

it('takes another interval, or none', async () => {
  const check = vi.fn();
  stop = watchForUpdates(check, { everyMs: null });
  await vi.advanceTimersByTimeAsync(5 * HOUR);
  expect(check).not.toHaveBeenCalled();
  stop();
  stop = watchForUpdates(check, { everyMs: 1000 });
  await vi.advanceTimersByTimeAsync(1000);
  expect(check).toHaveBeenCalledOnce();
});

it('runs one check at a time, but does not wait for a stuck one', async () => {
  const check = vi.fn(() => new Promise(() => {}));
  stop = watchForUpdates(check);
  show();
  pageShow(true);
  await vi.advanceTimersByTimeAsync(29_999);
  show();
  expect(check).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  show();
  expect(check).toHaveBeenCalledTimes(2);
});

it('tries again after a check that failed', async () => {
  const check = vi.fn(async () => {
    throw new Error('offline');
  });
  stop = watchForUpdates(check);
  show();
  await settle();
  show();
  expect(check).toHaveBeenCalledTimes(2);
});

it('stops', async () => {
  const check = vi.fn();
  watchForUpdates(check)();
  show();
  pageShow(true);
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(check).not.toHaveBeenCalled();
});
