import { clearAndroidMediaLyricsCache } from './androidMediaBridge';
import { clearDontKillMyAppMemoryCache } from './dontKillMyApp';
import { clearProviderCache } from './httpHost';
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
  if (typeof console !== 'undefined' && import.meta.env.DEV) {
    console.debug(`[cache] dropped in-memory caches (${reason})`);
  }
};

let initialized = false;

export const initCacheControl = () => {
  if (initialized || typeof window === 'undefined') {
    return;
  }
  initialized = true;
  // Android calls this from Activity.onTrimMemory so provider, candidate,
  // stream, lyrics and artwork caches release memory under pressure.
  window.__SONARIUM_TRIM_MEMORY__ = (level: number) => {
    trimInMemoryCaches('trim-memory');
    if (import.meta.env.DEV) {
      console.debug(`[cache] onTrimMemory(${level})`);
    }
  };
};
