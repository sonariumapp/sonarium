import React from 'react';

import App from './App';
import { initLogStream } from './hooks/useLogStream';
import { applyThemeFromSettingsIfAny } from './services/advancedThemeService';
import {
  restoreAutoSnapshotIfNeeded,
  startAutoSnapshots,
} from './services/autoSnapshots';
import { initBridgeHandler } from './services/bridge/bridgeHandler';
import { initCacheControl } from './services/cacheControl';
import { registerBuiltInCoreSettings } from './services/coreSettings';
import { initDiagnostics } from './services/diagnostics';
import { initDiscoveryService } from './services/discoveryService';
import { installDynamicStyleAdoption } from './services/dynamicStyles';
import { initHistoryService } from './services/history';
import { initHistoryRetention } from './services/historyRetention';
import { initHttpApiHandler } from './services/httpApi';
import {
  applyLanguageFromSettings,
  initLanguageWatcher,
} from './services/languageService';
import { loadMarketplaceThemes } from './services/marketplaceThemeDirService';
import { initMobileEnhancements } from './services/mobileEnhancements';
import { registerBuiltInMonochromeProvider } from './services/monochromeProvider';
import { initNativeOfflineGate } from './services/nativeOfflineGate';
import { restoreNativePlaybackState } from './services/nativePlaybackRestore';
import { initNativePrivacyGate } from './services/nativePrivacyGate';
import { initPerformanceMode } from './services/performanceMode';
import { initPlaybackEventBridge } from './services/playbackEventBridge';
import { startPlaybackPositionPersistence } from './services/playbackPositionPersistence';
import {
  restorePlaybackSession,
  restorePlaybackSessionPreferences,
} from './services/playbackSessionRestore';
import { hydratePluginsFromRegistry } from './services/plugins/pluginBootstrap';
import { providersHost, providersStoreReady } from './services/providersHost';
import { getEffectiveDark } from './services/themePreference';
import { ytdlpHost } from './services/ytdlpHost';
import { initializeDownloadStore } from './stores/downloadStore';
import { initializeFavoritesStore } from './stores/favoritesStore';
import { initializePlaylistStore } from './stores/playlistStore';
import { startQueuePersistence } from './stores/queue/persistence';
import { initializeQueueStore } from './stores/queue/queueStore';
import { initializeSettingsStore } from './stores/settingsStore';
import { initializeShortcutsStore } from './stores/shortcutsStore';
import { hydrateThemeStore } from './stores/themeStore';
import {
  applyDeviceProfileToDocument,
  detectDeviceProfile,
} from './utils/deviceProfile';
import { isAndroidRuntime } from './utils/runtime';

const registerBuiltInYoutubeProvider = () => {
  if (providersHost.get('youtube', 'streaming')) {
    return;
  }
  providersHost.register({
    id: 'youtube',
    kind: 'streaming',
    name: 'YouTube',
    searchForTrack: async (artist: string, title: string) => {
      const safeTitle = title.replace(/"/g, '');
      const [quoted, plain] = await Promise.allSettled([
        ytdlpHost.search(`${artist} "${safeTitle}"`),
        ytdlpHost.search(`${artist} ${title}`),
      ]);
      const raw = [
        ...(quoted.status === 'fulfilled' ? quoted.value : []),
        ...(plain.status === 'fulfilled' ? plain.value : []),
      ];
      const seen = new Set<string>();
      return raw
        .filter((r) => {
          if (seen.has(r.id)) {
            return false;
          }
          seen.add(r.id);
          return true;
        })
        .map((r) => ({
          id: r.id,
          title: r.title,
          durationMs: r.duration ? r.duration * 1000 : undefined,
          thumbnail: r.thumbnail ?? undefined,
          failed: false,
          source: { provider: 'youtube', id: r.id },
        }));
    },
    getStreamUrl: async (candidateId: string) => {
      const info = await ytdlpHost.getStream(
        `https://www.youtube.com/watch?v=${candidateId}`,
      );
      return {
        url: info.stream_url,
        protocol: 'https',
        durationMs: info.duration ? info.duration * 1000 : undefined,
        container: info.container ?? undefined,
        codec: info.codec ?? undefined,
        source: { provider: 'youtube', id: candidateId },
      };
    },
  });
};

const initializeStores = async (): Promise<void> => {
  // Settings are read by the other stores, so load them first. The rest are
  // independent files: running them together avoids a chain of IPC round
  // trips before the first paint, which is noticeable on low-end phones.
  await initializeSettingsStore();
  // Register providers only after the persisted selection is loaded.
  await providersStoreReady;
  // Restore shuffle/repeat and provider before the queue loads so a saved
  // shuffle order is accepted by the queue load.
  await restorePlaybackSessionPreferences();
  await Promise.all([
    initializeShortcutsStore(),
    initializeDownloadStore(),
    initializeQueueStore(),
    initializeFavoritesStore(),
    initializePlaylistStore(),
  ]);
  await registerBuiltInYoutubeProvider();
  if (isAndroidRuntime()) {
    registerBuiltInMonochromeProvider();
  }
  // Settle the preferred provider before the plugin pass registers SoundCloud.
  // A persisted explicit choice is kept.
  providersHost.resolveActiveOnBootstrap();
};

const initRemoteControl = () => {
  // Sonarium Jam is opt-in and only starts its local server when the user
  // turns it on. The bridge must be ready before the server starts because it
  // loads paired device tokens through the bridge during startup.
  return initBridgeHandler()
    .catch(() => {})
    .then(() => initHttpApiHandler().catch(() => {}));
};

const initLanguage = () =>
  applyLanguageFromSettings().then(() => initLanguageWatcher());

const initThemes = (marketplaceThemes: Promise<void>) =>
  marketplaceThemes
    .then(() => {
      try {
        hydrateThemeStore();
      } catch {
        // Ignore
      }
    })
    .then(() => applyThemeFromSettingsIfAny().catch(() => {}));

const startBackgroundTasks = () => {
  initMobileEnhancements();
  initHistoryRetention();
  void initRemoteControl();
  void hydratePluginsFromRegistry().catch((error) => {
    console.error('Plugin hydration failed', error);
  });
};

export const initPlayerApp = async (
  root: ReturnType<typeof import('react-dom/client').createRoot>,
) => {
  initLogStream();
  initDiagnostics();

  // Recover a missing or empty favorites/library state from the newest valid
  // local snapshot before any store hydrates and can write over it.
  await restoreAutoSnapshotIfNeeded();

  // The theme scan only needs app storage, so overlap it with store hydration
  // instead of adding another serial step before the first paint.
  const marketplaceThemes = loadMarketplaceThemes().catch(() => {});

  await initializeStores().then(() => registerBuiltInCoreSettings());
  await Promise.all([
    restorePlaybackSession(),
    initNativeOfflineGate(),
    initNativePrivacyGate(),
  ]);
  // A live native service survives WebView/activity recreation; adopt its
  // state instead of mounting a stale disk-restored source.
  restoreNativePlaybackState();
  startPlaybackPositionPersistence();
  startQueuePersistence();
  startAutoSnapshots();
  initCacheControl();

  // Nothing below depends on the order of the others, so do not make the
  // phone wait for each IPC round trip in turn.
  await Promise.all([
    initDiscoveryService(),
    initPlaybackEventBridge(),
    initHistoryService(),
    initLanguage(),
    initThemes(marketplaceThemes),
  ]);

  // Apply the persisted mode before the first React paint so explicit light
  // or dark users do not see the opposite theme flash in. Performance mode is
  // applied here too: low-end phones should not render one full-effects frame
  // before the background tasks flatten shading and motion.
  // Apply PonyDroidOS/KYF42 layout flags before the first React paint so
  // performance mode can read them during initialization.
  applyDeviceProfileToDocument(detectDeviceProfile());
  initPerformanceMode();
  document.documentElement.setAttribute(
    'data-theme',
    getEffectiveDark() ? 'dark' : 'light',
  );

  // Themes, Sonner and plugins inject <style> tags. Some Android WebViews do
  // not attach a stylesheet to those, so adopt them as constructed sheets.
  installDynamicStyleAdoption();

  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );

  // Plugin hydration and mobile bridge listening are needed for the first
  // interaction, not for the first frame. Start them once React has been
  // handed the tree so they no longer sit on the path to first paint.
  startBackgroundTasks();
};
