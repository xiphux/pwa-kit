const TIMEOUT_MS = 10_000;

export interface ScriptCheckOptions {
  /**
   * The app's entry page. Default: '/'. If it redirects, the page it leads to
   * counts, so avoid one that sends signed-out visitors to another app.
   */
  page?: string;
}

/**
 * A check for a new version that compares the module script the entry page names
 * with the one this page was loaded with. For builds that put a content hash in
 * the script's name. Anything but a good page with such a script is no update.
 */
export function scriptCheck({
  page = '/',
}: ScriptCheckOptions = {}): () => Promise<boolean> {
  const running = scriptPath(document, location.href);

  return async () => {
    if (!running) return false;
    try {
      const response = await fetch(page, {
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return false;
      const served = scriptPath(
        new DOMParser().parseFromString(await response.text(), 'text/html'),
        response.url || new URL(page, location.href).href,
      );
      return served !== null && served !== running;
    } catch {
      return false;
    }
  };
}

/** The path of the page's module script, for a page that was loaded from `url`. */
function scriptPath(from: Document, url: string): string | null {
  const src = from
    .querySelector('script[type="module"][src]')
    ?.getAttribute('src');
  if (!src) return null;
  // By hand, since a parsed document's baseURI ignores where it came from.
  const base = from.querySelector('base[href]')?.getAttribute('href') ?? '';
  return new URL(src, new URL(base, url)).pathname;
}
