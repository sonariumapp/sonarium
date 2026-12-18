import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearDisposableCaches, getStorageBreakdown } from './storage';

const storageMocks = vi.hoisted(() => ({
  storageBreakdown: vi.fn(),
  storageClearCache: vi.fn(),
  trim: vi.fn(),
}));

vi.mock('./tauri/bindings', () => ({
  commands: {
    storageBreakdown: storageMocks.storageBreakdown,
    storageClearCache: storageMocks.storageClearCache,
  },
}));
vi.mock('./cacheControl', () => ({
  trimInMemoryCaches: storageMocks.trim,
}));

const originalAndroid = window.SonariumAndroid;

describe('storage service', () => {
  beforeEach(() => {
    storageMocks.storageBreakdown.mockReset();
    storageMocks.storageClearCache.mockReset();
    storageMocks.trim.mockReset();
    window.SonariumAndroid = undefined;
  });

  afterEach(() => {
    window.SonariumAndroid = originalAndroid;
  });

  it('merges app data sizes with the Android WebView cache and local files', async () => {
    storageMocks.storageBreakdown.mockResolvedValue({
      cacheBytes: 10,
      downloadsBytes: 200,
      historyBytes: 30,
      pluginsBytes: 40,
    });
    window.SonariumAndroid = {
      getStorageInfo: () =>
        JSON.stringify({
          cacheDirBytes: 7,
          webViewCacheBytes: 5,
          localFilesBytes: 500,
        }),
    } as unknown as Window['SonariumAndroid'];

    await expect(getStorageBreakdown()).resolves.toEqual({
      cacheBytes: 12,
      downloadBytes: 200,
      localFilesBytes: 500,
      historyBytes: 30,
      pluginsBytes: 40,
    });
  });

  it('reports local files as unknown when the bridge cannot read them', async () => {
    storageMocks.storageBreakdown.mockResolvedValue({
      cacheBytes: 10,
      downloadsBytes: 0,
      historyBytes: 0,
      pluginsBytes: 0,
    });
    window.SonariumAndroid = {
      getStorageInfo: () =>
        JSON.stringify({ webViewCacheBytes: 0, localFilesBytes: -1 }),
    } as unknown as Window['SonariumAndroid'];

    const breakdown = await getStorageBreakdown();
    expect(breakdown.localFilesBytes).toBeNull();
    expect(breakdown.cacheBytes).toBe(10);
  });

  it('clears native webview and app caches without touching user data', async () => {
    const clearCaches = vi.fn();
    window.SonariumAndroid = {
      clearCaches,
    } as unknown as Window['SonariumAndroid'];
    storageMocks.storageClearCache.mockResolvedValue({
      removedBytes: 12,
      removedFiles: 2,
    });

    await clearDisposableCaches();

    expect(storageMocks.trim).toHaveBeenCalledWith('clear-cache');
    expect(clearCaches).toHaveBeenCalledTimes(1);
    expect(storageMocks.storageClearCache).toHaveBeenCalledTimes(1);
  });
});
