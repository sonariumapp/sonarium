import { LazyStore } from '@tauri-apps/plugin-store';
import { create } from 'zustand';

import type {
  SettingDefinition,
  SettingSource,
  SettingValue,
} from '@nuclearplayer/plugin-sdk';

import { normalizeSettingDefinition } from '../services/settingsDefinitions';

const SETTINGS_FILE = 'settings.json';
const store = new LazyStore(SETTINGS_FILE);

type Registry = Record<string, SettingDefinition>;
type Values = Record<string, SettingValue>;

type State = {
  definitions: Registry;
  values: Values;
  loaded: boolean;
  loadFromDisk: () => Promise<void>;
  register: (
    definitions: SettingDefinition[],
    source: SettingSource,
  ) => string[];
  getValue: (fullyQualifiedId: string) => SettingValue;
  setValue: (fullyQualifiedId: string, value: SettingValue) => Promise<void>;
};

export const useSettingsStore = create<State>((set, get) => ({
  definitions: {},
  values: {},
  loaded: false,
  loadFromDisk: async () => {
    let storeEntries: [string, unknown][] = [];
    try {
      storeEntries = await store.entries();
    } catch (error) {
      // A corrupt or unreadable settings file must not block startup with a
      // blank window; fall back to defaults so the user can recover/change it.
      console.warn('Failed to read settings; using defaults', error);
    }
    const loadedValues: Values = {};
    for (const [key, entryValue] of storeEntries) {
      loadedValues[String(key)] = entryValue as SettingValue;
    }
    set({ values: loadedValues, loaded: true });
  },
  register: (definitions, source) => {
    const fullyQualifiedIds: string[] = [];
    const definitionsMap: Registry = { ...get().definitions };
    const list = Array.isArray(definitions) ? definitions : [];
    for (const definition of list) {
      const fullDefinition = normalizeSettingDefinition(definition, source);
      if (!fullDefinition) {
        console.warn(
          `Ignoring invalid setting definition from ${source.type === 'plugin' ? `plugin ${source.pluginId}` : 'core'}`,
        );
        continue;
      }
      const fullyQualifiedId = normalizeId(source, fullDefinition.id);
      definitionsMap[fullyQualifiedId] = fullDefinition;
      fullyQualifiedIds.push(fullyQualifiedId);
    }
    set({ definitions: definitionsMap });
    return fullyQualifiedIds;
  },
  getValue: (fullyQualifiedId) => {
    const { values, definitions } = get();
    const currentValue = values[fullyQualifiedId];
    if (currentValue !== undefined) {
      return currentValue;
    }
    return definitions[fullyQualifiedId]?.default;
  },
  setValue: async (fullyQualifiedId, value) => {
    const nextValues = { ...get().values, [fullyQualifiedId]: value };
    set({ values: nextValues });
    try {
      await store.set(fullyQualifiedId, value as unknown);
      await store.save();
    } catch (error) {
      // Keep the in-memory value usable even if the settings file cannot be
      // written (read-only storage, transient I/O error); UI callers should
      // not get an unhandled rejection from a toggle or theme selection.
      console.warn('Failed to persist setting; keeping it in memory', error);
    }
  },
}));

const normalizeId = (source: SettingSource, id: string): string => {
  if (source.type === 'plugin') {
    return `plugin.${source.pluginId}.${id}`;
  }
  return `core.${id}`;
};

export const initializeSettingsStore = async (): Promise<void> => {
  await useSettingsStore.getState().loadFromDisk();
};

export const unregisterPluginSettings = (
  pluginId: string,
): SettingDefinition[] => {
  const definitions = useSettingsStore.getState().definitions;
  const nextDefinitions: Registry = {};
  const removed: SettingDefinition[] = [];
  for (const [key, definition] of Object.entries(definitions)) {
    if (
      definition.source?.type === 'plugin' &&
      definition.source.pluginId === pluginId
    ) {
      removed.push(definition);
    } else {
      nextDefinitions[key] = definition;
    }
  }
  if (removed.length > 0) {
    useSettingsStore.setState({ definitions: nextDefinitions });
  }
  return removed;
};

export const removePluginSettingValues = (pluginId: string): void => {
  const prefix = `plugin.${pluginId}.`;
  const values = useSettingsStore.getState().values;
  const nextValues: Values = {};
  const removedKeys: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith(prefix)) {
      removedKeys.push(key);
    } else {
      nextValues[key] = value;
    }
  }
  if (removedKeys.length === 0) {
    return;
  }
  useSettingsStore.setState({ values: nextValues });
  void Promise.all(removedKeys.map((key) => store.delete(key)))
    .then(() => store.save())
    .catch((error) => {
      console.warn('Failed to remove plugin settings from disk', error);
    });
};

export const registerCoreSettings = (
  definitions: SettingDefinition[],
): string[] => {
  return useSettingsStore.getState().register(definitions, { type: 'core' });
};

export const getSetting = (fullyQualifiedId: string): SettingValue =>
  useSettingsStore.getState().getValue(fullyQualifiedId);

export const setSetting = async (
  fullyQualifiedId: string,
  value: SettingValue,
): Promise<void> =>
  useSettingsStore.getState().setValue(fullyQualifiedId, value);
