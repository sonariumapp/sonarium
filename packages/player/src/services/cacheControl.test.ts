import { afterEach, describe, expect, it, vi } from 'vitest';

import { initCacheControl, trimInMemoryCaches } from './cacheControl';

const clears = vi.hoisted(() => ({
  lyrics: vi.fn(),
  mediaLyrics: vi.fn(),
  provider: vi.fn(),
  streaming: vi.fn(),
  monochrome: vi.fn(),
  pluginCompiler: vi.fn(),
  dkma: vi.fn(),
}));

vi.mock('./mobileLyrics', () => ({ clearMobileLyricsCache: clears.lyrics }));
vi.mock('./androidMediaBridge', () => ({
  clearAndroidMediaLyricsCache: clears.mediaLyrics,
}));
vi.mock('./httpHost', () => ({ clearProviderCache: clears.provider }));
vi.mock('./streamingHost', () => ({
  clearStreamingHostCaches: clears.streaming,
}));
vi.mock('./monochromeProvider', () => ({
  clearMonochromeProviderCaches: clears.monochrome,
}));
vi.mock('./plugins/pluginCompiler', () => ({
  clearPluginCompileCache: clears.pluginCompiler,
}));
vi.mock('./dontKillMyApp', () => ({
  clearDontKillMyAppMemoryCache: clears.dkma,
}));

describe('cacheControl', () => {
  afterEach(() => {
    vi.clearAllMocks();
    delete window.__SONARIUM_TRIM_MEMORY__;
  });

  it('drops lyrics, provider, candidate, stream and plugin caches together', () => {
    trimInMemoryCaches('trim-memory');

    expect(clears.lyrics).toHaveBeenCalledTimes(1);
    expect(clears.mediaLyrics).toHaveBeenCalledTimes(1);
    expect(clears.provider).toHaveBeenCalledTimes(1);
    expect(clears.streaming).toHaveBeenCalledTimes(1);
    expect(clears.monochrome).toHaveBeenCalledTimes(1);
    expect(clears.pluginCompiler).toHaveBeenCalledTimes(1);
    expect(clears.dkma).toHaveBeenCalledTimes(1);
  });

  it('installs the Android onTrimMemory bridge handler', () => {
    initCacheControl();
    expect(typeof window.__SONARIUM_TRIM_MEMORY__).toBe('function');

    window.__SONARIUM_TRIM_MEMORY__?.(60);

    expect(clears.lyrics).toHaveBeenCalledTimes(1);
    expect(clears.provider).toHaveBeenCalledTimes(1);
    expect(clears.streaming).toHaveBeenCalledTimes(1);
  });
});
