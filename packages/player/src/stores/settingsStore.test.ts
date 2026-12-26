import { beforeEach, describe, expect, it } from 'vitest';

import type { SettingDefinition } from '@nuclearplayer/plugin-sdk';

import {
  parsePluginPermissions,
  PluginCapabilityError,
} from '../services/plugins/pluginPermissions';
import {
  createCoreSettingsHost,
  createPluginSettingsHost,
} from '../services/settingsHost';
import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import {
  getSetting,
  initializeSettingsStore,
  registerCoreSettings,
  removePluginSettingValues,
  setSetting,
  unregisterPluginSettings,
  useSettingsStore,
} from './settingsStore';

describe('useSettingsStore', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: false });
  });

  describe('initial state', () => {
    it('starts with empty definitions and values, not loaded', async () => {
      const state = useSettingsStore.getState();
      expect(state.definitions).toEqual({});
      expect(state.values).toEqual({});
      expect(state.loaded).toBe(false);
    });
  });

  describe('core settings', () => {
    it('registerCoreSettings registers definitions and exposes defaults', async () => {
      const defs: SettingDefinition[] = [
        {
          id: 'general.language',
          title: 'Language',
          category: 'general',
          kind: 'string',
          default: 'en',
        },
      ];
      const registered = registerCoreSettings(defs);
      expect(registered).toContain('core.general.language');
      const value = useSettingsStore
        .getState()
        .getValue('core.general.language');
      expect(value).toBe('en');
    });

    it('createCoreSettingsHost get/set persists values via store', async () => {
      const host = createCoreSettingsHost();
      await host.set('general.language', 'fr');
      const stored = getSetting('core.general.language');
      expect(stored).toBe('fr');
      const readBack = await host.get<string>('general.language');
      expect(readBack).toBe('fr');
    });

    it('subscribe notifies listeners on value changes', async () => {
      const host = createCoreSettingsHost();
      const seen: Array<string | undefined> = [];
      const unsubscribe = host.subscribe<string>(
        'general.language',
        (value) => {
          seen.push(value);
        },
      );
      await host.set('general.language', 'fr');
      unsubscribe();
      expect(seen[0]).toBe('fr');
    });
  });

  describe('plugin settings', () => {
    it('createPluginSettingsHost prefixes ids and isolates per plugin', async () => {
      const hostA = createPluginSettingsHost('p1', 'Plugin One');
      const hostB = createPluginSettingsHost('p2', 'Plugin Two');

      await hostA.register([
        {
          id: 'feature.enabled',
          title: 'Enabled',
          category: 'Example',
          kind: 'boolean',
          default: false,
        },
      ]);

      await hostB.register([
        {
          id: 'feature.enabled',
          title: 'Enabled',
          category: 'Example',
          kind: 'boolean',
          default: true,
        },
      ]);

      expect(
        useSettingsStore.getState().definitions['plugin.p1.feature.enabled'],
      ).toBeTruthy();
      expect(
        useSettingsStore.getState().definitions['plugin.p2.feature.enabled'],
      ).toBeTruthy();

      await hostA.set('feature.enabled', true);
      const aValue = useSettingsStore
        .getState()
        .getValue('plugin.p1.feature.enabled');
      const bValue = useSettingsStore
        .getState()
        .getValue('plugin.p2.feature.enabled');
      expect(aValue).toBe(true);
      expect(await hostA.get<string>('feature.enabled')).toBe(true);
      expect(bValue).toBe(true);
      expect(await hostB.get<string>('feature.enabled')).toBe(true);

      await hostB.set('feature.enabled', false);
      const aValue2 = useSettingsStore
        .getState()
        .getValue('plugin.p1.feature.enabled');
      const bValue2 = useSettingsStore
        .getState()
        .getValue('plugin.p2.feature.enabled');
      expect(aValue2).toBe(true);
      expect(await hostA.get<string>('feature.enabled')).toBe(true);
      expect(bValue2).toBe(false);
      expect(await hostB.get<string>('feature.enabled')).toBe(false);
    });

    it('requires the storage capability for global settings access', async () => {
      const scopedHost = createPluginSettingsHost(
        'p1',
        'Plugin One',
        parsePluginPermissions(['none']),
      );

      await expect(
        scopedHost.getGlobal('core.theme.dark'),
      ).rejects.toBeInstanceOf(PluginCapabilityError);
      await expect(
        scopedHost.setGlobal('core.theme.dark', true),
      ).rejects.toBeInstanceOf(PluginCapabilityError);

      const storageHost = createPluginSettingsHost(
        'p1',
        'Plugin One',
        parsePluginPermissions(['storage']),
      );
      await storageHost.setGlobal('core.theme.dark', true);
      expect(await storageHost.getGlobal('core.theme.dark')).toBe(true);
    });

    it('does not let a plugin read another plugin namespace through getGlobal', async () => {
      await setSetting('plugin.other.secret', 'value');
      const host = createPluginSettingsHost(
        'p1',
        'Plugin One',
        parsePluginPermissions(['storage']),
      );

      await expect(
        host.getGlobal('plugin.other.secret'),
      ).rejects.toBeInstanceOf(PluginCapabilityError);
    });
  });

  describe('persistence', () => {
    it('initializeSettingsStore loads values from disk using Tauri store', async () => {
      await setSetting('core.general.language', 'fr');
      useSettingsStore.setState({ definitions: {}, values: {}, loaded: false });
      await initializeSettingsStore();
      const loaded = getSetting('core.general.language');
      expect(loaded).toBe('fr');
    });
  });

  describe('definition normalization and cleanup', () => {
    it('drops malformed plugin definitions and sanitizes enum options', async () => {
      const host = createPluginSettingsHost('p1', 'Plugin One');
      const result = await host.register([
        {
          id: 'bad-enum',
          title: 'Bad enum',
          category: 'plugins',
          kind: 'enum',
        },
        {
          id: 'bad-kind',
          title: 'Bad kind',
          category: 'plugins',
          kind: 'unknown',
        },
        {
          id: 'good-enum',
          title: 'Good enum',
          category: 'plugins',
          kind: 'enum',
          widget: { type: 'radio' },
          options: [
            { value: 'a', label: 'A' },
            { value: 2, label: 'Bad' },
            null,
          ],
        },
        {
          id: 'missing-title',
          category: '',
          kind: 'string',
        },
      ] as unknown as Parameters<typeof host.register>[0]);

      expect(result.registered).toEqual([
        'plugin.p1.good-enum',
        'plugin.p1.missing-title',
      ]);
      const definitions = useSettingsStore.getState().definitions;
      expect(definitions['plugin.p1.bad-enum']).toBeUndefined();
      expect(definitions['plugin.p1.bad-kind']).toBeUndefined();
      expect(definitions['plugin.p1.good-enum']).toMatchObject({
        title: 'Good enum',
        options: [{ value: 'a', label: 'A' }],
        widget: { type: 'radio' },
      });
      expect(definitions['plugin.p1.missing-title']).toMatchObject({
        title: 'missing-title',
        category: 'general',
      });
    });

    it('unregisters plugin definitions and removes plugin values', async () => {
      registerCoreSettings([
        {
          id: 'general.language',
          title: 'Language',
          category: 'general',
          kind: 'string',
          default: 'en',
        },
      ]);
      const host = createPluginSettingsHost('p1', 'Plugin One');
      await host.register([
        {
          id: 'enabled',
          title: 'Enabled',
          category: 'plugins',
          kind: 'boolean',
          default: false,
        },
      ]);
      await host.set('enabled', true);
      await setSetting('plugin.p1.enabled', true);

      const removed = unregisterPluginSettings('p1');
      expect(removed).toHaveLength(1);
      expect(
        useSettingsStore.getState().definitions['plugin.p1.enabled'],
      ).toBeUndefined();
      expect(
        useSettingsStore.getState().definitions['core.general.language'],
      ).toBeDefined();

      removePluginSettingValues('p1');
      expect(
        useSettingsStore.getState().values['plugin.p1.enabled'],
      ).toBeUndefined();
      expect(
        useSettingsStore.getState().getValue('core.general.language'),
      ).toBe('en');
    });
  });
});
