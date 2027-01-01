// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { scriptCheck } from '../../../../src/update/browser/index.ts';

const page = (src: string) =>
  `<!doctype html><script>0</script><script crossorigin src="${src}" type="module"></script>`;
const fetched = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  document.head.innerHTML = '';
  const script = document.createElement('script');
  // Set as text, so that happy-dom does not load it.
  script.setAttribute('type', 'module');
  script.setAttribute('src', '/assets/index-old.js');
  vi.spyOn(document, 'querySelector').mockReturnValue(script);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fetched.mockReset();
});

it('is true once the page names another script, past the cache', async () => {
  const changed = scriptCheck({ page: '/app' });
  fetched.mockResolvedValueOnce(new Response(page('/assets/index-old.js')));
  expect(await changed()).toBe(false);
  fetched.mockResolvedValueOnce(new Response(page('/assets/index-new.js')));
  expect(await changed()).toBe(true);
  expect(fetched).toHaveBeenCalledWith(
    '/app',
    expect.objectContaining({ cache: 'no-store' }),
  );
});

it.each([
  ['an error page', () => new Response(page('/new.js'), { status: 502 })],
  ['a page without a script', () => new Response('<p>Maintenance</p>')],
  ['a failure', () => Promise.reject(new TypeError('offline'))],
])('is false for %s', async (_what, answer) => {
  fetched.mockImplementationOnce(async () => answer());
  expect(await scriptCheck()()).toBe(false);
});

it('does not ask if this page has no such script', async () => {
  vi.spyOn(document, 'querySelector').mockReturnValue(null);
  expect(await scriptCheck()()).toBe(false);
  expect(fetched).not.toHaveBeenCalled();
});

it("resolves a relative script against the page's base", async () => {
  vi.stubGlobal('location', new URL('https://app.example/chat/12'));
  document.head.innerHTML = '<base href="/">';
  const script = document.createElement('script');
  script.setAttribute('src', 'main-old.js');
  vi.spyOn(document, 'querySelector').mockImplementation((selector) =>
    selector.startsWith('base') ? document.head.firstElementChild : script,
  );
  const changed = scriptCheck();
  const served = (name: string) => new Response(`<base href="/">${page(name)}`);
  fetched.mockResolvedValueOnce(served('main-old.js'));
  expect(await changed()).toBe(false);
  fetched.mockResolvedValueOnce(served('main-new.js'));
  expect(await changed()).toBe(true);
});
