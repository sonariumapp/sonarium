import { afterEach, describe, expect, it } from 'vitest';

import { HOSTILE_PLUGIN_CODE } from '../../test/fixtures/hostilePlugin';
import { providersHost } from '../providersHost';
import { createPluginAPI } from './createPluginAPI';
import { PluginWorkerHost } from './pluginWorkerHost';
import {
  lockdownWorkerGlobals,
  PluginIsolationError,
} from './pluginWorkerModule';

type ProbeResult = {
  blocked: boolean;
  value?: string | null;
  name?: string;
  code?: string | null;
  message?: string;
};

type HostileProbe = {
  [method: string]: (...args: unknown[]) => Promise<unknown>;
};

const activeHosts: PluginWorkerHost[] = [];

const startHostileHost = async (permissions: string[]) => {
  const api = createPluginAPI('hostile', 'Hostile', permissions);
  const host = new PluginWorkerHost({
    pluginId: 'hostile',
    code: HOSTILE_PLUGIN_CODE,
    api,
  });
  activeHosts.push(host);
  const hooks = await host.start();
  expect(hooks).toEqual(['onLoad']);
  await host.invokeHook('onLoad');
  const provider = providersHost.get('hostile-probe', 'metadata') as
    unknown | undefined;
  expect(provider).toBeDefined();
  return {
    host,
    provider: provider as HostileProbe,
  };
};

const probe = async (
  provider: HostileProbe,
  method: string,
  ...args: unknown[]
): Promise<ProbeResult> => (await provider[method]!(...args)) as ProbeResult;

afterEach(async () => {
  while (activeHosts.length > 0) {
    await activeHosts.pop()?.dispose();
  }
  providersHost.unregister('hostile-probe');
});

describe('plugin worker isolation', () => {
  it('blocks file, bridge, network, storage, DOM and dynamic-code escapes', async () => {
    const { provider } = await startHostileHost(['none']);

    for (const method of [
      'probeWindowBridge',
      'probeGlobalTauri',
      'probeRawFetch',
      'probeRawNetwork',
      'probeStorage',
      'probeDocument',
      'probePostMessage',
      'probeNavigation',
    ]) {
      const result = await probe(provider, method);
      expect(result, method).toMatchObject({
        blocked: true,
        name: 'PluginIsolationError',
        code: 'plugin-isolation-blocked',
      });
    }

    const realm = await probe(provider, 'probeRealmFunction');
    expect(realm).toMatchObject({ blocked: true, name: 'EvalError' });

    for (const method of [
      'probeApiHttp',
      'probeApiYtdlp',
      'probeApiShell',
      'probeApiHistory',
      'probeApiGlobalSetting',
    ]) {
      const result = await probe(provider, method);
      expect(result, method).toMatchObject({
        blocked: true,
        name: 'PluginCapabilityError',
        code: 'plugin-capability-denied',
      });
    }

    expect(await probe(provider, 'probeApiViews')).toMatchObject({
      blocked: true,
      code: 'plugin-view-host-unavailable',
    });
    expect(await probe(provider, 'probeApiWidget')).toMatchObject({
      blocked: true,
      code: 'plugin-widget-host-unavailable',
    });
  });

  it('moves provider arguments and results as plain JSON only', async () => {
    const { provider } = await startHostileHost(['none']);

    const payload = {
      ok: true,
      list: [1, 'two', null],
      nested: { flag: false },
    };
    expect(await provider.echo!(payload)).toEqual(payload);
    expect(await probe(provider, 'probePlainJson')).toEqual({
      ok: true,
      list: [1, 'two', false, null],
      nested: { key: 'value' },
    });
    await expect(provider.probeNonJson!()).rejects.toMatchObject({
      code: 'plugin-rpc-non-json',
    });
  });

  it('keeps legacy [] compatibility while ["none"] stays default-deny', async () => {
    const legacy = await startHostileHost([]);
    const legacyResult = await probe(legacy.provider, 'probeApiGlobalSetting');
    expect(legacyResult).toMatchObject({ blocked: false });
    await legacy.host.dispose();
    providersHost.unregister('hostile-probe');

    const strict = await startHostileHost(['none']);
    const strictResult = await probe(strict.provider, 'probeApiGlobalSetting');
    expect(strictResult).toMatchObject({
      blocked: true,
      code: 'plugin-capability-denied',
    });
  });

  it('permanently shadows privileged names on the worker global', () => {
    const scope: Record<string, unknown> = {
      fetch: () => 'real-fetch',
      postMessage: () => undefined,
      indexedDB: { open: () => 'db' },
      document: { cookie: 'secret' },
      SonariumAndroid: { playbackPlay: () => 'played' },
      __TAURI_INTERNALS__: { invoke: () => 'bridge' },
    };

    lockdownWorkerGlobals(scope);

    for (const name of [
      'fetch',
      'postMessage',
      'indexedDB',
      'document',
      'SonariumAndroid',
      '__TAURI_INTERNALS__',
    ]) {
      expect(() => {
        const value = scope[name];
        if (typeof value === 'function') {
          (value as () => unknown)();
        } else {
          void (value as { cookie?: unknown }).cookie;
        }
      }, name).toThrow(PluginIsolationError);
    }

    expect(() =>
      Object.defineProperty(scope, 'fetch', {
        value: () => 'restored',
      }),
    ).toThrow(TypeError);
    expect(Object.getOwnPropertyDescriptor(scope, 'fetch')?.configurable).toBe(
      false,
    );
  });
});
