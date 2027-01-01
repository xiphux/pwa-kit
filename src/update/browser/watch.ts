const HOUR_MS = 60 * 60 * 1000;
/** After this long, a check that has not finished no longer holds up the next. */
const STUCK_AFTER_MS = 30_000;

export interface WatchOptions {
  /** Also check this often while visible. Default: one hour. null: only when shown again. */
  everyMs?: number | null;
}

/**
 * Run `check` when the page becomes visible, when it is restored from the
 * back/forward cache, and on the interval. Returns a function that stops it.
 *
 * An installed iOS app is mostly resumed from memory, so the browser's own
 * check, made on navigation, almost never runs. A long absence can end in a
 * `pageshow` without a `visibilitychange`.
 */
export function watchForUpdates(
  check: () => unknown,
  { everyMs = HOUR_MS }: WatchOptions = {},
): () => void {
  if (typeof document === 'undefined') return () => {};
  let runningSince: number | null = null;

  async function run() {
    if (document.visibilityState !== 'visible') return;
    const started = Date.now();
    if (runningSince !== null && started - runningSince < STUCK_AFTER_MS) {
      return;
    }
    runningSince = started;
    try {
      await check();
    } catch {
      // Most often offline. The next event tries again.
    } finally {
      if (runningSince === started) runningSince = null;
    }
  }

  const onVisible = () => void run();
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) void run();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('pageshow', onPageShow);
  const timer = everyMs === null ? undefined : setInterval(onVisible, everyMs);
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('pageshow', onPageShow);
    clearInterval(timer);
  };
}
