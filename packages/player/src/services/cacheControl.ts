import { clearAndroidMediaLyricsCache } from './androidMediaBridge';
import { clearDontKillMyAppMemoryCache } from './dontKillMyApp';
import { clearProviderCache } from './httpHost';
import { clearLyricsTranslationCache } from './lyricsTranslation';
import { clearMobileLyricsCache } from './mobileLyrics';
import { clearMonochromeProviderCaches } from './monochromeProvider';
import { clearPluginCompileCache } from './plugins/pluginCompiler';
import { clearStreamingHostCaches } from './streamingHost';

declare global {
  interface Window {
    __SONARIUM_TRIM_MEMORY__?: (level: number) => void;
  }
}

export type CacheTrimReason =
  'trim-memory' | 'clear-cache' | 'low-storage' | 'background';

// Android ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW. Below this level the
// process is still comfortably running and clearing fetched view data would
// only cause churn; at or above it the heavy rebuildable caches are dropped.
const TRIM_MEMORY_RUNNING_LOW = 10;

type PressureCacheHandler = () => void;
const pressureCacheHandlers = new Set<PressureCacheHandler>();

/**
 * Register a heavy rebuildable cache (for example the React Query cache) to
 * clear when Android reports low memory or the user clears the app cache.
 */
export const registerPressureCacheHandler = (
  handler: PressureCacheHandler,
): (() => void) => {
  pressureCacheHandlers.add(handler);
  return () => {
    pressureCacheHandlers.delete(handler);
  };
};

const clearPressureCaches = () => {
  for (const handler of pressureCacheHandlers) {
    try {
      handler();
    } catch {
      // A broken handler must not stop the remaining caches from clearing.
    }
  }
};

/**
 * Drop in-memory caches that can be rebuilt from disk or the network.
 * User data (downloads, playlists, history, settings, plugins) is never touched.
 */
export const trimInMemoryCaches = (reason: CacheTrimReason = 'trim-memory') => {
  clearMobileLyricsCache();
  clearAndroidMediaLyricsCache();
  clearProviderCache();
  clearStreamingHostCaches();
  clearMonochromeProviderCaches();
  clearPluginCompileCache();
  clearDontKillMyAppMemoryCache();
  clearLyricsTranslationCache();
  if (reason === 'clear-cache') {
    clearPressureCaches();
  }
  if (typeof console !== 'undefined' && import.meta.env.DEV) {
    console.debug(`[cache] dropped in-memory caches (${reason})`);
  }
};

let initialized = false;

export const initCacheControl = () => {
  if (typeof window === 'undefined') {
    return;
  }
  if (initialized && window.__SONARIUM_TRIM_MEMORY__) {
    return;
  }
  initialized = true;
  // Android calls this from Activity.onTrimMemory so provider, candidate,
  // stream, lyrics and artwork caches release memory under pressure.
  window.__SONARIUM_TRIM_MEMORY__ = (level: number) => {
    trimInMemoryCaches('trim-memory');
    if (level >= TRIM_MEMORY_RUNNING_LOW) {
      clearPressureCaches();
    }
    if (import.meta.env.DEV) {
      console.debug(`[cache] onTrimMemory(${level})`);
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      trimInMemoryCaches('background');
    }
  });
};
