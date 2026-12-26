import type { SettingDefinition } from '@nuclearplayer/plugin-sdk';

import {
  removePluginSettingValues,
  unregisterPluginSettings,
  useSettingsStore,
} from '../../stores/settingsStore';
import { widgetRegistry } from '../widgetRegistry';

const archivedSettings = new Map<string, SettingDefinition[]>();

export const archiveAndUnregisterPluginSettings = (pluginId: string): void => {
  const removed = unregisterPluginSettings(pluginId);
  if (removed.length > 0) {
    archivedSettings.set(pluginId, removed);
  }
  widgetRegistry.unregisterPlugin(pluginId);
};

export const restoreArchivedPluginSettings = (
  pluginId: string,
  pluginName?: string,
): void => {
  const definitions = archivedSettings.get(pluginId);
  if (!definitions || definitions.length === 0) {
    return;
  }
  useSettingsStore
    .getState()
    .register(definitions, { type: 'plugin', pluginId, pluginName });
};

export const forgetArchivedPluginSettings = (pluginId: string): void => {
  archivedSettings.delete(pluginId);
};

export const clearPluginArtifacts = (
  pluginId: string,
  removeValues = false,
): void => {
  unregisterPluginSettings(pluginId);
  widgetRegistry.unregisterPlugin(pluginId);
  archivedSettings.delete(pluginId);
  if (removeValues) {
    removePluginSettingValues(pluginId);
  }
};
