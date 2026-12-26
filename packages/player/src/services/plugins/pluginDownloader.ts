import { appDataDir, join } from '@tauri-apps/api/path';
import { BaseDirectory, remove } from '@tauri-apps/plugin-fs';

import { ensureDir } from '../../utils/path';
import { downloadFile, extractZip, sha256File } from '../tauri/commands';

let appDataDirPromise: Promise<string> | null = null;
const getCachedAppDataDir = (): Promise<string> => {
  appDataDirPromise ??= appDataDir();
  return appDataDirPromise;
};

const DOWNLOADS_DIR = 'plugins/.downloads';

const assertSafeDownloadId = (pluginId: string): string => {
  if (
    !pluginId ||
    pluginId === '.' ||
    pluginId === '..' ||
    /[\\/\0]/.test(pluginId)
  ) {
    throw new Error('Unsafe plugin id for download path');
  }
  return pluginId;
};

type DownloadPluginOptions = {
  pluginId: string;
  downloadUrl: string;
  sha256: string;
};

const getDownloadsDir = async (): Promise<string> => {
  await ensureDir(DOWNLOADS_DIR);
  const base = await getCachedAppDataDir();
  return join(base, DOWNLOADS_DIR);
};

export const downloadAndExtractPlugin = async ({
  pluginId,
  downloadUrl,
  sha256,
}: DownloadPluginOptions): Promise<string> => {
  const safeId = assertSafeDownloadId(pluginId);
  const downloadsDir = await getDownloadsDir();
  const zipPath = await join(downloadsDir, `${safeId}.zip`);
  const extractPath = await join(downloadsDir, safeId);
  const relativeZipPath = await join(DOWNLOADS_DIR, `${safeId}.zip`);

  await downloadFile(downloadUrl, zipPath);
  const actualSha256 = await sha256File(zipPath);
  if (actualSha256 !== sha256) {
    throw new Error(
      `plugin.zip sha256 mismatch: expected ${sha256}, got ${actualSha256}`,
    );
  }
  await extractZip(zipPath, extractPath);
  await remove(relativeZipPath, { baseDir: BaseDirectory.AppData });

  return extractPath;
};

export const cleanupDownload = async (pluginId: string): Promise<void> => {
  if (
    !pluginId ||
    pluginId === '.' ||
    pluginId === '..' ||
    /[\\/\0]/.test(pluginId)
  ) {
    return;
  }
  const downloadsDir = await getDownloadsDir();
  const extractPath = await join(downloadsDir, pluginId);

  try {
    await remove(extractPath, { recursive: true });
  } catch {
    // Ignore cleanup errors - directory may not exist
  }
};
