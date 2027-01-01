import { useSyncExternalStore } from 'react';

import { isRequestBlocked } from './privacyGuard';

export type ConnectivitySource = {
  onLine?: boolean;
};

export class OfflineError extends Error {
  readonly code = 'browser-offline';

  constructor() {
    super('No internet connection');
    this.name = 'OfflineError';
  }
}

export const isOfflineError = (error: unknown): error is OfflineError =>
  error instanceof OfflineError ||
  (error instanceof Error &&
    (error as { code?: string }).code === 'browser-offline');

const currentNavigator = (): ConnectivitySource | undefined =>
  typeof navigator === 'undefined' ? undefined : navigator;

export const isNavigatorOnline = (source?: ConnectivitySource): boolean =>
  source?.onLine !== false;

export const isBrowserOffline = (): boolean =>
  !isNavigatorOnline(currentNavigator());

/**
 * Offline only stops network destinations: local schemes and loopback (the
 * local stream server, a local translation server) keep working without
 * internet, matching the strict offline policy.
 */
export const isOfflineBlockedUrl = (
  input: string,
  offline = isBrowserOffline(),
): boolean => offline && isRequestBlocked(input, true);

export const subscribeConnectivity = (
  listener: () => void,
  source?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
): (() => void) => {
  if (!source) {
    return () => {};
  }
  source.addEventListener('online', listener);
  source.addEventListener('offline', listener);
  return () => {
    source.removeEventListener('online', listener);
    source.removeEventListener('offline', listener);
  };
};

const subscribeBrowserConnectivity = (listener: () => void): (() => void) =>
  subscribeConnectivity(
    listener,
    typeof window === 'undefined' ? undefined : window,
  );

export const useOnlineStatus = (): boolean =>
  useSyncExternalStore(
    subscribeBrowserConnectivity,
    () => !isBrowserOffline(),
    () => true,
  );
