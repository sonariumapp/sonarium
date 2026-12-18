import { afterEach, describe, expect, it } from 'vitest';

import type { Track } from '@nuclearplayer/model';

import { eventBus } from '../eventBus';
import { providersHost } from '../providersHost';
import { createPluginAPI } from './createPluginAPI';
import { PluginWorkerHost } from './pluginWorkerHost';

type AsyncProbe = {
  [method: string]: (...args: unknown[]) => Promise<unknown>;
};

const activeHosts: PluginWorkerHost[] = [];

const startHost = async (pluginId: string, code: string) => {
  const api = createPluginAPI(pluginId, pluginId, ['none']);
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

  it('rejects when a plugin exports a non-object module', async () => {
    await expect(startHost('invalid', 'module.exports = 42;')).rejects.toThrow(
      'Plugin must export a default object.',
    );
  });
});
