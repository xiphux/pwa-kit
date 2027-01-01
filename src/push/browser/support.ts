export type PushSupport = 'supported' | 'install-first' | 'unsupported';

/**
 * Whether this browser can receive push. 'install-first' is an iPhone or iPad
 * browser tab, where push works only in an app added to the Home Screen.
 */
export function pushSupport(): PushSupport {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'unsupported';
  }
  if (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  ) {
    return 'supported';
  }
  return isIos() && !isInstalled() ? 'install-first' : 'unsupported';
}

function isIos(): boolean {
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) return true;
  // An iPad asks for desktop sites by default, and then calls itself a Mac.
  // No Mac has a touch screen.
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

function isInstalled(): boolean {
  const { standalone } = navigator as Navigator & { standalone?: boolean };
  return (
    standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true
  );
}
