import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  isBrowserOffline,
  isNavigatorOnline,
  isOfflineBlockedUrl,
  isOfflineError,
  OfflineError,
  subscribeConnectivity,
  useOnlineStatus,
} from './connectivity';

const setNavigatorOnline = (value: boolean | undefined) => {
  if (value === undefined) {
    Reflect.deleteProperty(navigator, 'onLine');
    return;
  }
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    get: () => value,
  });
};

afterEach(() => {
  setNavigatorOnline(undefined);
});

describe('connectivity helpers', () => {
  it('treats only an explicit false onLine as offline', () => {
    expect(isNavigatorOnline({ onLine: true })).toBe(true);
    expect(isNavigatorOnline({ onLine: false })).toBe(false);
    expect(isNavigatorOnline({})).toBe(true);
    expect(isNavigatorOnline(undefined)).toBe(true);
  });

  it('reads the browser offline state from navigator', () => {
    setNavigatorOnline(false);
    expect(isBrowserOffline()).toBe(true);
    setNavigatorOnline(true);
    expect(isBrowserOffline()).toBe(false);
  });

  it('blocks remote URLs while offline but keeps loopback and local schemes', () => {
    expect(isOfflineBlockedUrl('https://api.deezer.com/search', true)).toBe(
      true,
    );
    expect(isOfflineBlockedUrl('http://127.0.0.1:9100/local/a.mp3', true)).toBe(
      false,
    );
    expect(isOfflineBlockedUrl('data:audio/mp4;base64,abc', true)).toBe(false);
    expect(isOfflineBlockedUrl('https://api.deezer.com/search', false)).toBe(
      false,
    );
  });

  it('notifies listeners on online and offline events until unsubscribed', () => {
    const source = new EventTarget();
    const listener = vi.fn();
    const unsubscribe = subscribeConnectivity(listener, source);

    source.dispatchEvent(new Event('offline'));
    source.dispatchEvent(new Event('online'));
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    source.dispatchEvent(new Event('offline'));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('updates useOnlineStatus when connectivity changes', () => {
    setNavigatorOnline(true);
    const { result } = renderHook(() => useOnlineStatus());
    expect(result.current).toBe(true);

    setNavigatorOnline(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current).toBe(false);

    setNavigatorOnline(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current).toBe(true);
  });

  it('identifies offline errors', () => {
    const error = new OfflineError();
    expect(isOfflineError(error)).toBe(true);
    expect(isOfflineError(new Error('offline'))).toBe(false);
  });
});
