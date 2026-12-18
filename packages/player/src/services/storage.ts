import { trimInMemoryCaches } from './cacheControl';
import { commands } from './tauri/bindings';

export type StorageBreakdown = {
  cacheBytes: number;
  downloadBytes: number;
  localFilesBytes: number | null;
  historyBytes: number;
  pluginsBytes: number;
};

type NativeStorageInfo = {
  cacheDirBytes?: number;
  webViewCacheBytes?: number;
  localFilesBytes?: number;
};

type AndroidStorageBridge = {
  getStorageInfo?: () => string;
  clearCaches?: () => string;
};

const readNativeStorageInfo = (): NativeStorageInfo => {
  if (typeof window === 'undefined') {
    return {};
  }
  const bridge = window.SonariumAndroid as
    (Window['SonariumAndroid'] & AndroidStorageBridge) | undefined;
  if (typeof bridge?.getStorageInfo !== 'function') {
    return {};
  }
  try {
    const parsed = JSON.parse(bridge.getStorageInfo()) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as NativeStorageInfo)
      : {};
  } catch {
    return {};
  }
};

const nonNegative = (value: unknown): number => {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
};

export const getStorageBreakdown = async (): Promise<StorageBreakdown> => {
  const nativeInfo = readNativeStorageInfo();
  const appData = await commands.storageBreakdown();
  const localRaw = Number(nativeInfo.localFilesBytes);
  const nativeCacheDir = Number(nativeInfo.cacheDirBytes);
  const appCacheBytes =
    Number.isFinite(nativeCacheDir) && nativeCacheDir >= 0
      ? nativeCacheDir
      : nonNegative(appData.cacheBytes);
  return {
    cacheBytes: appCacheBytes + nonNegative(nativeInfo.webViewCacheBytes),
    downloadBytes: nonNegative(appData.downloadsBytes),
    localFilesBytes:
      Number.isFinite(localRaw) && localRaw >= 0 ? localRaw : null,
    historyBytes: nonNegative(appData.historyBytes),
    pluginsBytes: nonNegative(appData.pluginsBytes),
  };
};

export const clearDisposableCaches = async (): Promise<void> => {
  trimInMemoryCaches('clear-cache');
  if (typeof window !== 'undefined') {
    const bridge = window.SonariumAndroid as
      (Window['SonariumAndroid'] & AndroidStorageBridge) | undefined;
    try {
      bridge?.clearCaches?.();
    } catch {
      // Native cache clearing is best-effort.
    }
  }
  await commands.storageClearCache();
};
