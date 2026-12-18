import '../../test/mocks/plugin-fs';

import { usePluginStore } from '../../stores/pluginStore';
import { PluginFsMock } from '../../test/mocks/plugin-fs';
import { resetInMemoryTauriStore } from '../../test/utils/inMemoryTauriStore';
import { seedRegistryEntry } from '../../test/utils/seedPlugins';
import { AppData, createPluginFolder } from '../../test/utils/testPluginFolder';
import { providersHost } from '../providersHost';
import { hydratePluginsFromRegistry, withTimeout } from './pluginBootstrap';

describe('withTimeout', () => {
  it('resolves a fast task', async () => {
    await expect(
      withTimeout(Promise.resolve('ok'), 'plugin', 50),
    ).resolves.toBe('ok');
  });

  it('rejects a hanging task so one plugin cannot block startup', async () => {
    await expect(
      withTimeout(new Promise(() => {}), 'plugin broken', 5),
    ).rejects.toThrow('plugin broken timed out');
  });

  it('clears the timeout after a fast task', async () => {
    vi.useFakeTimers();
    await withTimeout(Promise.resolve('ok'), 'plugin', 1000);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});

describe('hydratePluginsFromRegistry', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
    usePluginStore.setState({ plugins: {} });
    PluginFsMock.reset();
    providersHost.unregister('bootstrap-worker-probe');
  });

  afterEach(async () => {
    if (usePluginStore.getState().plugins['bootstrap-worker']) {
      await usePluginStore.getState().unloadPlugin('bootstrap-worker');
    }
    providersHost.unregister('bootstrap-worker-probe');
  });

  it('runs an enabled plugin onLoad in the worker and disposes it on unload', async () => {
    const path = `${AppData}/plugins/bootstrap-worker/1.0.0`;
    createPluginFolder(path, {
      id: 'bootstrap-worker',
      version: '1.0.0',
      main: 'index.js',
      permissions: ['none'],
    });
    PluginFsMock.setReadTextFileByMap({
      [`${path}/index.js`]: `
        module.exports = {
          onLoad(api) {
            api.Providers.register({
              id: 'bootstrap-worker-probe',
              kind: 'lyrics',
              name: 'Bootstrap Worker Probe',
              getLyrics: async () => undefined,
              ping: () => 'pong',
            });
          },
        };
      `,
    });
    await seedRegistryEntry({
      id: 'bootstrap-worker',
      version: '1.0.0',
      enabled: true,
    });

    await hydratePluginsFromRegistry();

    const plugin = usePluginStore.getState().getPlugin('bootstrap-worker');
    expect(plugin?.enabled).toBe(true);
    const provider = providersHost.get(
      'bootstrap-worker-probe',
      'lyrics',
    ) as unknown as { ping: () => Promise<string> } | undefined;
    expect(provider).toBeDefined();
    await expect(provider!.ping()).resolves.toBe('pong');

    await usePluginStore.getState().unloadPlugin('bootstrap-worker');
    expect(
      providersHost.get('bootstrap-worker-probe', 'lyrics'),
    ).toBeUndefined();
  });
});
