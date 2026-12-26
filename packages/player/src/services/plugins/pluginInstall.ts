import { type MarketplacePlugin } from '../../apis/pluginMarketplaceApi';
import { usePluginStore } from '../../stores/pluginStore';
import { providersHost } from '../providersHost';
import { cleanupDownload, downloadAndExtractPlugin } from './pluginDownloader';
import { PluginLoader } from './PluginLoader';
import {
  getRegistryEntry,
  removeRegistryEntry,
  upsertRegistryEntry,
} from './pluginRegistry';
import { assertNoDowngrade } from './pluginVersion';

export const installMarketplacePlugin = async (
  plugin: MarketplacePlugin,
): Promise<void> => {
  const { version, downloadUrl, sha256 } = plugin;
  if (!version || !downloadUrl || !sha256) {
    throw new Error(
      'plugin release is missing version, download url or sha256',
    );
  }

  const installed = await getRegistryEntry(plugin.id);
  assertNoDowngrade(plugin.id, installed?.version, version);

  const extractedPath = await downloadAndExtractPlugin({
    pluginId: plugin.id,
    downloadUrl,
    sha256,
  });

  let wroteRegistry = false;
  try {
    const manifest = await new PluginLoader(extractedPath).loadMetadata();
    if (manifest.id !== plugin.id) {
      throw new Error(
        `plugin manifest id mismatch: expected ${plugin.id}, got ${manifest.id}`,
      );
    }
    if (manifest.version !== version) {
      throw new Error(
        `plugin manifest version mismatch: expected ${version}, got ${manifest.version}`,
      );
    }

    // Reinstalling over a loaded plugin: unload it first, so
    // loadPluginFromPath does not early-return and leave the registry
    // pointing at the temp download path that cleanup removes below.
    if (usePluginStore.getState().plugins[plugin.id]) {
      await usePluginStore.getState().unloadPlugin(plugin.id);
    }

    const now = new Date().toISOString();
    await upsertRegistryEntry({
      id: plugin.id,
      version,
      path: extractedPath,
      installationMethod: 'store',
      icon: plugin.icon,
      enabled: false,
      installedAt: installed?.installedAt ?? now,
      lastUpdatedAt: now,
    });
    wroteRegistry = true;

    await usePluginStore.getState().loadPluginFromPath(extractedPath);
    if (!usePluginStore.getState().plugins[plugin.id]) {
      throw new Error(`Failed to load plugin ${plugin.id}`);
    }
    await usePluginStore.getState().enablePlugin(plugin.id);
    providersHost.resolveActiveOnBootstrap();
  } catch (error) {
    if (wroteRegistry) {
      try {
        if (installed) {
          await upsertRegistryEntry(installed);
        } else {
          await removeRegistryEntry(plugin.id);
        }
      } catch {
        // Best-effort registry rollback; keep the original install error.
      }
    }
    throw error;
  } finally {
    await cleanupDownload(plugin.id);
  }
};
