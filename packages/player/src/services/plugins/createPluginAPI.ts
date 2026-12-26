import { NuclearPluginAPI } from '@nuclearplayer/plugin-sdk';

import { dashboardHost } from '../../services/dashboardHost';
import { createPluginDiscordPresenceHost } from '../../services/discordPresenceHost';
import { discoveryHost } from '../../services/discoveryHost';
import { eventBus } from '../../services/eventBus';
import { favoritesHost } from '../../services/favoritesHost';
import { historyHost } from '../../services/historyHost';
import { httpHost } from '../../services/httpHost';
import { createLoggerHost } from '../../services/loggerHost';
import { lyricsHost } from '../../services/lyricsHost';
import { metadataHost } from '../../services/metadataHost';
import { navigationHost } from '../../services/navigationHost';
import { playbackHost } from '../../services/playbackHost';
import { playlistsHost } from '../../services/playlistsHost';
import { createPrivacyHttpHost } from '../../services/privacyHttpHost';
import { providersHost } from '../../services/providersHost';
import { queueHost } from '../../services/queueHost';
import { createPluginSettingsHost } from '../../services/settingsHost';
import { shellHost } from '../../services/shellHost';
import { streamingHost } from '../../services/streamingHost';
import { createViewsHost } from '../../services/viewsHost';
import { widgetRegistry } from '../../services/widgetRegistry';
import { ytdlpHost } from '../../services/ytdlpHost';
import {
  guardHost,
  parsePluginPermissions,
  requireUnrestrictedNetwork,
} from './pluginPermissions';

export const createPluginAPI = (
  pluginId: string,
  displayName: string,
  permissions: readonly string[] = [],
): NuclearPluginAPI => {
  const capabilities = parsePluginPermissions(permissions);

  const guardedYtdlp = new Proxy(ytdlpHost, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') {
        return value;
      }
      return (...args: unknown[]) => {
        requireUnrestrictedNetwork(pluginId, capabilities);
        return Reflect.apply(value, target, args);
      };
    },
  });

  const api: NuclearPluginAPI = new NuclearPluginAPI({
    settingsHost: createPluginSettingsHost(pluginId, displayName, capabilities),
    queueHost: guardHost(queueHost, pluginId, capabilities, 'queue'),
    providersHost,
    streamingHost,
    metadataHost,
    httpHost: createPrivacyHttpHost(pluginId, httpHost, permissions),
    ytdlpHost: guardedYtdlp,
    favoritesHost: guardHost(
      favoritesHost,
      pluginId,
      capabilities,
      'favorites',
    ),
    playbackHost: guardHost(playbackHost, pluginId, capabilities, 'playback'),
    playlistsHost: guardHost(
      playlistsHost,
      pluginId,
      capabilities,
      'playlists',
    ),
    dashboardHost,
    discoveryHost,
    eventsHost: eventBus,
    shellHost: guardHost(shellHost, pluginId, capabilities, 'shell'),
    lyricsHost,
    navigationHost,
    historyHost: guardHost(historyHost, pluginId, capabilities, 'history'),
    discordPresenceHost: guardHost(
      createPluginDiscordPresenceHost(pluginId),
      pluginId,
      capabilities,
      'discord-presence',
    ),
    viewsHost: createViewsHost(pluginId, displayName, () => api),
    widgetRegistry,
    pluginId,
    loggerHost: createLoggerHost(pluginId),
  });
  return api;
};
