/**
 * The open windows within the worker's scope, whether it controls them or not.
 * The browser also lists those of other apps on the same origin.
 */
export async function appWindows({
  clients,
  registration,
}: ServiceWorkerGlobalScope): Promise<readonly WindowClient[]> {
  const windows = await clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });
  return windows.filter(({ url }) => url.startsWith(registration.scope));
}
