import { GET_BUILD, messageType, SKIP_WAITING } from '../../shared/protocol.js';

export interface WorkerBuildOptions {
  /**
   * This build's name, written into the script by the bundler. Browsers compare
   * scripts byte by byte, so a worker without it may never count as new.
   */
  build: string;
}

/**
 * Answers the page's messages about updates. The worker waits until the page
 * says so: one that calls skipWaiting() on install takes over before the user
 * was asked.
 */
export function installUpdates(
  scope: ServiceWorkerGlobalScope,
  { build }: WorkerBuildOptions,
): void {
  // Kept on the scope, where a developer can also read it.
  Object.assign(scope, { __PWA_KIT_BUILD__: build });

  scope.addEventListener('message', (event) => {
    const type = messageType(event.data);
    if (type === SKIP_WAITING) event.waitUntil(scope.skipWaiting());
    if (type === GET_BUILD) event.ports[0]?.postMessage(build);
  });
}
