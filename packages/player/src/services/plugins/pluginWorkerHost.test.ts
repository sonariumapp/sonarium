import { afterEach, describe, expect, it } from 'vitest';

import type { Track } from '@nuclearplayer/model';

import { eventBus } from '../eventBus';
import { httpHost } from '../httpHost';
import { providersHost } from '../providersHost';
import { createPluginAPI } from './createPluginAPI';
import { PluginWorkerHost } from './pluginWorkerHost';

type AsyncProbe = {
  [method: string]: (...args: unknown[]) => Promise<unknown>;
};

const activeHosts: PluginWorkerHost[] = [];

const startHost = async (
  pluginId: string,
  code: string,
  permissions: string[] = ['none', 'providers', 'events'],
) => {
  const api = createPluginAPI(pluginId, pluginId, permissions);
  const host = new PluginWorkerHost({ pluginId, code, api });
  activeHosts.push(host);
  const hooks = await host.start();
  return { host, hooks };
};

afterEach(async () => {
  while (activeHosts.length > 0) {
    await activeHosts.pop()?.dispose();
  }
  providersHost.unregister('lifecycle-probe');
  providersHost.unregister('event-probe');
});

describe('PluginWorkerHost', () => {
  it('runs lifecycle hooks in the worker and cleans up registered providers', async () => {
    const { host, hooks } = await startHost(
      'lifecycle',
      `
        const seen = [];
        module.exports = {
          onLoad(api) {
            seen.push('onLoad');
            api.Providers.register({
              id: 'lifecycle-probe',
              kind: 'lyrics',
              name: 'Lifecycle Probe',
              getHooks: () => seen.slice(),
            });
          },
          onEnable() { seen.push('onEnable'); },
          onDisable() { seen.push('onDisable'); },
          onUnload() { seen.push('onUnload'); },
        };
      `,
    );

    expect(hooks).toEqual(['onLoad', 'onEnable', 'onDisable', 'onUnload']);
    await host.invokeHook('onLoad');
    await host.invokeHook('onEnable');
    await host.invokeHook('onDisable');
    await host.invokeHook('onUnload');

    const provider = providersHost.get(
      'lifecycle-probe',
      'lyrics',
    ) as unknown as AsyncProbe;
    expect(provider).toBeDefined();
    expect(await provider.getHooks!()).toEqual([
      'onLoad',
      'onEnable',
      'onDisable',
      'onUnload',
    ]);

    await host.dispose();
    expect(providersHost.get('lifecycle-probe', 'lyrics')).toBeUndefined();
  });

  it('delivers host events to worker subscriptions', async () => {
    const { host } = await startHost(
      'events',
      `
        let seen = null;
        module.exports = {
          onLoad(api) {
            api.Events.on('trackFinished', async (track) => {
              seen = track.title;
            });
            api.Providers.register({
              id: 'event-probe',
              kind: 'lyrics',
              name: 'Event Probe',
              getSeen: () => seen,
            });
          },
        };
      `,
    );
    await host.invokeHook('onLoad');
    const provider = providersHost.get(
      'event-probe',
      'lyrics',
    ) as unknown as AsyncProbe;
    const track: Track = {
      title: 'Demiurge',
      artists: [{ name: 'Meshuggah', roles: [] }],
      source: { provider: 'test', id: 'track-1' },
    };

    eventBus.emit('trackFinished', track);

    let seen: unknown = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      seen = await provider.getSeen!();
      if (seen === 'Demiurge') {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(seen).toBe('Demiurge');
  });

  it('delivers null-body HTTP statuses through the worker Http.fetch bridge', async () => {
    const fetchSpy = vi.spyOn(httpHost, 'fetch').mockResolvedValue({
      status: 204,
      headers: { 'x-test': '1' },
      body: '',
    });
    try {
      const api = createPluginAPI('http-null-body', 'Http Null Body', []);
      const host = new PluginWorkerHost({
        pluginId: 'http-null-body',
        api,
        code: `
          module.exports = {
            onLoad(api) {
              api.Providers.register({
                id: 'http-null-body-probe',
                kind: 'lyrics',
                name: 'Http Null Body Probe',
                fetchStatus: async () => {
                  const response = await api.Http.fetch('https://example.com/delete');
                  return { status: response.status, text: await response.text() };
                },
              });
            },
          };
        `,
      });
      activeHosts.push(host);
      await host.start();
      await host.invokeHook('onLoad');

      const provider = providersHost.get(
        'http-null-body-probe',
        'lyrics',
      ) as unknown as AsyncProbe;

      await expect(provider.fetchStatus!()).resolves.toEqual({
        status: 204,
        text: '',
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
      providersHost.unregister('http-null-body-probe');
    }
  });

  it('rejects when a plugin exports a non-object module', async () => {
    await expect(startHost('invalid', 'module.exports = 42;')).rejects.toThrow(
      'Plugin must export a default object.',
    );
  });

  it('times out and terminates a worker that never answers load', async () => {
    const terminate = vi.fn();
    const host = new PluginWorkerHost({
      pluginId: 'stalled-load',
      code: 'module.exports = {};',
      timeoutMs: 20,
      createWorker: () => ({
        postMessage: () => undefined,
        terminate,
        onMessage: () => undefined,
        onError: () => undefined,
      }),
    });
    activeHosts.push(host);

    await expect(host.start()).rejects.toMatchObject({
      code: 'plugin-worker-timeout',
    });
    expect(terminate).toHaveBeenCalled();
  });

  it('times out and disposes when onLoad never resolves', async () => {
    const api = createPluginAPI('stalled-hook', 'stalled-hook', ['none']);
    const host = new PluginWorkerHost({
      pluginId: 'stalled-hook',
      code: 'module.exports = { onLoad() { return new Promise(() => {}); } };',
      api,
      timeoutMs: 20,
    });
    activeHosts.push(host);
    await host.start();
    const disposeSpy = vi.spyOn(host, 'dispose');
    await expect(host.invokeHook('onLoad')).rejects.toMatchObject({
      code: 'plugin-worker-timeout',
    });
    expect(disposeSpy).toHaveBeenCalled();
  });
});
