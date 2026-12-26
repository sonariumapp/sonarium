import { mockIPC } from '@tauri-apps/api/mocks';

import { getRegistryEntry } from '../services/plugins/pluginRegistry';
import { widgetRegistry } from '../services/widgetRegistry';
import { NuclearPluginBuilder } from '../test/builders/NuclearPluginBuilder';
import { PluginStateBuilder } from '../test/builders/PluginStateBuilder';
import { PluginFsMock } from '../test/mocks/plugin-fs';
import { seedRegistryEntry } from '../test/utils/seedPlugins';
import { AppData, createPluginFolder } from '../test/utils/testPluginFolder';
import { usePluginStore } from './pluginStore';
import { useSettingsStore } from './settingsStore';

describe('usePluginStore', () => {
  beforeEach(() => {
    usePluginStore.setState({ plugins: {} });
    mockIPC((cmd) => {
      if (cmd === 'copy_dir_recursive') {
        return true;
      }
    });
  });

  describe('initial state', () => {
    it('starts empty', () => {
      expect(usePluginStore.getState().plugins).toEqual({});
    });
  });

  describe('reloadPlugin', () => {
    it('reloads a dev plugin and restores enabled state', async () => {
      createPluginFolder('/plugins/reloadable', {
        id: 'reloadable',
        version: '1.0.0',
      });

      await usePluginStore.getState().loadPluginFromPath('/plugins/reloadable');
      await usePluginStore.getState().enablePlugin('reloadable');

      createPluginFolder('/plugins/reloadable', {
        id: 'reloadable',
        version: '1.1.0',
      });

      await usePluginStore.getState().reloadPlugin('reloadable');

      const plugin = usePluginStore.getState().getPlugin('reloadable');
      expect(plugin?.metadata.version).toBe('1.1.0');
      expect(plugin?.path).toContain('1.1.0');
      expect(plugin?.enabled).toBe(true);

      const entry = await getRegistryEntry('reloadable');
      expect(entry?.version).toBe('1.1.0');
      expect(entry?.installationMethod).toBe('dev');
    });

    it('rejects when reloading a non-dev plugin', async () => {
      usePluginStore.setState({
        plugins: {
          'from-store': new PluginStateBuilder()
            .withId('from-store')
            .withInstallationMethod('store')
            .withOriginalPath(undefined)
            .withInstance(new NuclearPluginBuilder().build())
            .build(),
        },
      });

      await expect(
        usePluginStore.getState().reloadPlugin('from-store'),
      ).rejects.toThrow(
        'Plugin from-store cannot be reloaded. Reinstall it from the store.',
      );
    });
  });

  describe('removePlugin', () => {
    it('removes plugin files and registry entry', async () => {
      createPluginFolder('/plugins/removable', { id: 'removable' });

      await usePluginStore.getState().loadPluginFromPath('/plugins/removable');

      const removeMock = PluginFsMock.setRemoveFor(
        '/plugins/removable/1.0.0',
        '/home/user/.local/share/com.nuclearplayer',
        true,
      );

      const callsBefore = removeMock.mock.calls.length;

      await usePluginStore.getState().removePlugin('removable');

      const newCalls = removeMock.mock.calls.slice(callsBefore);
      expect(newCalls).toEqual([
        [
          'plugins/removable/1.0.0',
          {
            baseDir: '/home/user/.local/share/com.nuclearplayer',
            recursive: true,
          },
        ],
      ]);

      const plugin = usePluginStore.getState().getPlugin('removable');
      expect(plugin).toBeUndefined();
      const entry = await getRegistryEntry('removable');
      expect(entry).toBeUndefined();
    });

    it('removes registry entry for plugin not currently loaded', async () => {
      createPluginFolder('/plugins/orphan', { id: 'orphan' });

      await usePluginStore.getState().loadPluginFromPath('/plugins/orphan');
      await usePluginStore.getState().unloadPlugin('orphan');

      const removeMock = PluginFsMock.setRemoveFor(
        '/plugins/orphan/1.0.0',
        '/home/user/.local/share/com.nuclearplayer',
        true,
      );
      const callsBefore = removeMock.mock.calls.length;

      await usePluginStore.getState().removePlugin('orphan');

      const newCalls = removeMock.mock.calls.slice(callsBefore);
      expect(newCalls).toEqual([
        [
          'plugins/orphan/1.0.0',
          {
            baseDir: '/home/user/.local/share/com.nuclearplayer',
            recursive: true,
          },
        ],
      ]);

      const entry = await getRegistryEntry('orphan');
      expect(entry).toBeUndefined();
    });
  });

  describe('getters', () => {
    it('getPlugin undefined when missing', () => {
      expect(usePluginStore.getState().getPlugin('x')).toBeUndefined();
    });
    it('getPlugin returns existing', () => {
      const plugin = new PluginStateBuilder().withId('p1').build();
      usePluginStore.setState({ plugins: { p1: plugin } });
      expect(usePluginStore.getState().getPlugin('p1')).toEqual(plugin);
    });
    it('getAllPlugins returns array', () => {
      const p1 = new PluginStateBuilder().withId('p1').build();
      const p2 = new PluginStateBuilder().withId('p2').build();
      usePluginStore.setState({ plugins: { p1, p2 } });
      expect(usePluginStore.getState().getAllPlugins()).toHaveLength(2);
    });
  });

  describe('loadPluginFromPath', () => {
    it('loads a plugin', async () => {
      createPluginFolder('/plugins/plain', {
        id: 'plain',
      });

      await usePluginStore.getState().loadPluginFromPath('/plugins/plain');
      const plugin = usePluginStore.getState().getPlugin('plain');
      expect(plugin?.enabled).toBe(false);
      expect(plugin?.warning).toBe(false);
      expect(plugin?.warnings).toEqual([]);
    });

    it('loads a plugin with warnings', async () => {
      createPluginFolder('/plugins/perm-plugin', {
        id: 'perm-plugin',
        permissions: ['alpha', 'beta'],
      });

      await usePluginStore
        .getState()
        .loadPluginFromPath('/plugins/perm-plugin');
      const plugin = usePluginStore.getState().getPlugin('perm-plugin');
      expect(plugin?.enabled).toBe(false);
      expect(plugin?.warning).toBe(true);
      expect(plugin?.warnings[0]).toMatch(/Unknown permissions: alpha, beta/);
    });

    it('skips inserting on load failure', async () => {
      await usePluginStore
        .getState()
        .loadPluginFromPath('/plugins/fail-plugin');
      const plugin = usePluginStore.getState().getPlugin('fail-plugin');
      expect(plugin).toBeUndefined();
    });

    it('does not insert duplicate id and does not throw', async () => {
      createPluginFolder('/plugins/plain', { id: 'plain' });
      await usePluginStore.getState().loadPluginFromPath('/plugins/plain');
      const sizeBefore = usePluginStore.getState().getAllPlugins().length;
      await usePluginStore.getState().loadPluginFromPath('/plugins/plain');
      const sizeAfter = usePluginStore.getState().getAllPlugins().length;
      expect(sizeAfter).toBe(sizeBefore);
    });

    it('tracks dev installation metadata', async () => {
      createPluginFolder('/plugins/meta', { id: 'meta' });

      await usePluginStore.getState().loadPluginFromPath('/plugins/meta');

      const plugin = usePluginStore.getState().getPlugin('meta');
      expect(plugin?.installationMethod).toBe('dev');
      expect(plugin?.originalPath).toBe('/plugins/meta');

      const entry = await getRegistryEntry('meta');
      expect(entry?.installationMethod).toBe('dev');
      expect(entry?.originalPath).toBe('/plugins/meta');
    });
  });

  describe('enable/disable', () => {
    it('enables plugin and calls onEnable if present', async () => {
      const onEnable = vi.fn();
      const id = 'with-enable';
      usePluginStore.setState({
        plugins: {
          [id]: new PluginStateBuilder()
            .withId(id)
            .withInstance(
              new NuclearPluginBuilder().withOnEnable(onEnable).build(),
            )
            .build(),
        },
      });
      await usePluginStore.getState().enablePlugin(id);
      expect(onEnable).toHaveBeenCalled();
      expect(usePluginStore.getState().getPlugin(id)?.enabled).toBe(true);
    });

    it('disables plugin and calls onDisable if present', async () => {
      const onDisable = vi.fn();
      const id = 'with-disable';
      usePluginStore.setState({
        plugins: {
          [id]: new PluginStateBuilder()
            .withId(id)
            .withEnabled(true)
            .withInstance(
              new NuclearPluginBuilder().withOnDisable(onDisable).build(),
            )
            .build(),
        },
      });
      await usePluginStore.getState().disablePlugin(id);
      expect(onDisable).toHaveBeenCalled();
      expect(usePluginStore.getState().getPlugin(id)?.enabled).toBe(false);
    });

    it('enablePlugin throws if missing', async () => {
      await expect(
        usePluginStore.getState().enablePlugin('missing'),
      ).rejects.toThrow('Plugin missing not found');
    });

    it('disablePlugin throws if missing', async () => {
      await expect(
        usePluginStore.getState().disablePlugin('missing'),
      ).rejects.toThrow('Plugin missing not found');
    });

    it('enablePlugin throws when instance missing', async () => {
      usePluginStore.setState({
        plugins: { p1: new PluginStateBuilder().withId('p1').build() },
      });
      await expect(
        usePluginStore.getState().enablePlugin('p1'),
      ).rejects.toThrow('Plugin p1 has no instance');
    });

    it('disablePlugin throws when instance missing', async () => {
      usePluginStore.setState({
        plugins: {
          p1: new PluginStateBuilder().withId('p1').withEnabled(true).build(),
        },
      });
      await expect(
        usePluginStore.getState().disablePlugin('p1'),
      ).rejects.toThrow('Plugin p1 has no instance');
    });
  });

  describe('unloadPlugin', () => {
    it('unloads plugin (enabled -> disable -> unload)', async () => {
      const onDisable = vi.fn();
      const onUnload = vi.fn();
      const id = 'to-unload';
      usePluginStore.setState({
        plugins: {
          [id]: new PluginStateBuilder()
            .withId(id)
            .withEnabled(true)
            .withInstance(
              new NuclearPluginBuilder()
                .withOnDisable(onDisable)
                .withOnUnload(onUnload)
                .build(),
            )
            .build(),
        },
      });
      await usePluginStore.getState().unloadPlugin(id);
      expect(onDisable).toHaveBeenCalled();
      expect(onUnload).toHaveBeenCalled();
      expect(usePluginStore.getState().getPlugin(id)).toBeUndefined();
    });

    it('unloads plugin without onUnload', async () => {
      const id = 'simple-unload';
      usePluginStore.setState({
        plugins: {
          [id]: new PluginStateBuilder()
            .withId(id)
            .withInstance(new NuclearPluginBuilder().build())
            .build(),
        },
      });
      await usePluginStore.getState().unloadPlugin(id);
      expect(usePluginStore.getState().getPlugin(id)).toBeUndefined();
    });

    it('throws for missing plugin', async () => {
      await expect(
        usePluginStore.getState().unloadPlugin('missing'),
      ).rejects.toThrow('Plugin missing not found');
    });

    it('still removes plugin if errors during unload chain', async () => {
      const onDisable = vi.fn().mockRejectedValue(new Error('disable failed'));
      const id = 'error-unload';
      usePluginStore.setState({
        plugins: {
          [id]: new PluginStateBuilder()
            .withId(id)
            .withEnabled(true)
            .withInstance(
              new NuclearPluginBuilder().withOnDisable(onDisable).build(),
            )
            .build(),
        },
      });
      await expect(usePluginStore.getState().unloadPlugin(id)).rejects.toThrow(
        'disable failed',
      );
      expect(usePluginStore.getState().getPlugin(id)).toBeUndefined();
    });
  });

  describe('settings and widget cleanup', () => {
    const registerPluginSettings = (id: string) => {
      useSettingsStore.getState().register(
        [
          {
            id: 'enabled',
            title: 'Enabled',
            category: 'plugins',
            kind: 'boolean',
            default: true,
          },
        ],
        { type: 'plugin', pluginId: id, pluginName: 'Test Plugin' },
      );
      widgetRegistry.register(id, 'widget', () => null);
    };

    beforeEach(() => {
      useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
    });

    it('unregisters settings and widgets on disable and restores definitions on enable', async () => {
      const id = 'lifecycle-plugin';
      const onEnable = vi.fn();
      const onDisable = vi.fn();
      usePluginStore.setState({
        plugins: {
          [id]: new PluginStateBuilder()
            .withId(id)
            .withEnabled(true)
            .withInstance(
              new NuclearPluginBuilder()
                .withOnEnable(onEnable)
                .withOnDisable(onDisable)
                .build(),
            )
            .build(),
        },
      });
      registerPluginSettings(id);

      await usePluginStore.getState().disablePlugin(id);

      expect(
        useSettingsStore.getState().definitions[
          'plugin.lifecycle-plugin.enabled'
        ],
      ).toBeUndefined();
      expect(widgetRegistry.get(id, 'widget')).toBeUndefined();

      await usePluginStore.getState().enablePlugin(id);

      expect(onEnable).toHaveBeenCalled();
      expect(
        useSettingsStore.getState().definitions[
          'plugin.lifecycle-plugin.enabled'
        ],
      ).toBeDefined();
      expect(widgetRegistry.get(id, 'widget')).toBeUndefined();
    });

    it('unregisters settings and widgets on unload', async () => {
      const id = 'unload-settings-plugin';
      usePluginStore.setState({
        plugins: {
          [id]: new PluginStateBuilder()
            .withId(id)
            .withInstance(new NuclearPluginBuilder().build())
            .build(),
        },
      });
      registerPluginSettings(id);

      await usePluginStore.getState().unloadPlugin(id);

      expect(
        useSettingsStore.getState().definitions[
          'plugin.unload-settings-plugin.enabled'
        ],
      ).toBeUndefined();
      expect(widgetRegistry.get(id, 'widget')).toBeUndefined();
    });

    it('removes settings, widgets and values when removing a plugin', async () => {
      createPluginFolder('/plugins/removable-settings', {
        id: 'removable-settings',
      });
      await usePluginStore
        .getState()
        .loadPluginFromPath('/plugins/removable-settings');
      registerPluginSettings('removable-settings');
      await useSettingsStore
        .getState()
        .setValue('plugin.removable-settings.enabled', false);

      PluginFsMock.setRemoveFor(
        '/plugins/removable-settings/1.0.0',
        '/home/user/.local/share/com.nuclearplayer',
        true,
      );

      await usePluginStore.getState().removePlugin('removable-settings');

      expect(
        useSettingsStore.getState().definitions[
          'plugin.removable-settings.enabled'
        ],
      ).toBeUndefined();
      expect(
        useSettingsStore.getState().values['plugin.removable-settings.enabled'],
      ).toBeUndefined();
      expect(
        widgetRegistry.get('removable-settings', 'widget'),
      ).toBeUndefined();
    });
  });

  describe('android install gating', () => {
    const ANDROID_USER_AGENT =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36';

    const withAndroidUserAgent = async (run: () => Promise<void>) => {
      Object.defineProperty(window.navigator, 'userAgent', {
        value: ANDROID_USER_AGENT,
        configurable: true,
      });
      try {
        await run();
      } finally {
        delete (window.navigator as { userAgent?: string }).userAgent;
      }
    };

    it('refuses to load a local plugin path on android', async () => {
      await withAndroidUserAgent(async () => {
        createPluginFolder('/plugins/sideloaded', { id: 'sideloaded' });

        await usePluginStore
          .getState()
          .loadPluginFromPath('/plugins/sideloaded');

        expect(
          usePluginStore.getState().getPlugin('sideloaded'),
        ).toBeUndefined();
        expect(await getRegistryEntry('sideloaded')).toBeUndefined();
      });
    });

    it('still loads a store-installed plugin from the managed downloads dir on android', async () => {
      await withAndroidUserAgent(async () => {
        const downloadsPath = `${AppData}/plugins/.downloads/from-store`;
        createPluginFolder(downloadsPath, { id: 'from-store' });
        await seedRegistryEntry({
          id: 'from-store',
          path: downloadsPath,
          installationMethod: 'store',
        });

        await usePluginStore.getState().loadPluginFromPath(downloadsPath);

        const plugin = usePluginStore.getState().getPlugin('from-store');
        expect(plugin?.metadata.version).toBe('1.0.0');
        expect(plugin?.installationMethod).toBe('store');

        const entry = await getRegistryEntry('from-store');
        expect(entry?.installationMethod).toBe('store');
        expect(entry?.path).toContain('/plugins/from-store/1.0.0');
      });
    });
  });
});
