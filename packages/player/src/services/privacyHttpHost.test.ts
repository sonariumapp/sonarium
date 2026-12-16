import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HttpHost } from '@nuclearplayer/plugin-sdk';

import { setSetting } from '../stores/settingsStore';
import { PluginCapabilityError } from './plugins/pluginPermissions';
import { STRICT_OFFLINE_SETTING_ID, StrictOfflineError } from './privacyGuard';
import { createPrivacyHttpHost } from './privacyHttpHost';
import { clearPrivacyLog, getPrivacyLog } from './privacyLog';

const setStrictOffline = (value: boolean): Promise<void> =>
  setSetting(STRICT_OFFLINE_SETTING_ID, value);

const createHost = (): HttpHost => ({
  fetch: vi.fn().mockResolvedValue({
    status: 200,
    headers: {},
    body: 'ok',
  }),
});

describe('createPrivacyHttpHost', () => {
  beforeEach(async () => {
    clearPrivacyLog();
    await setStrictOffline(false);
  });

  afterEach(async () => {
    clearPrivacyLog();
    await setStrictOffline(false);
  });

  it('records plugin requests with the plugin id', async () => {
    const host = createHost();
    const wrapped = createPrivacyHttpHost('demo', host);

    const response = await wrapped.fetch('https://example.com/lyrics?q=track');

    expect(response.status).toBe(200);
    expect(host.fetch).toHaveBeenCalledTimes(1);
    expect(getPrivacyLog()[0]).toMatchObject({
      host: 'example.com',
      path: '/lyrics',
      pluginId: 'demo',
      kind: 'plugin-http',
    });
  });

  it('does not call the underlying host when strict offline blocks it', async () => {
    await setStrictOffline(true);
    const host = createHost();
    const wrapped = createPrivacyHttpHost('demo', host);

    await expect(
      wrapped.fetch('https://example.com/lyrics'),
    ).rejects.toBeInstanceOf(StrictOfflineError);
    expect(host.fetch).not.toHaveBeenCalled();
    expect(getPrivacyLog()[0]?.blocked).toBe(true);
  });

  it('keeps requests inside the declared network scope', async () => {
    const host = createHost();
    const wrapped = createPrivacyHttpHost('demo', host, [
      'network:api.example.com',
    ]);

    await expect(
      wrapped.fetch('https://evil.example/track'),
    ).rejects.toBeInstanceOf(PluginCapabilityError);
    expect(host.fetch).not.toHaveBeenCalled();

    const response = await wrapped.fetch('https://api.example.com/track');
    expect(response.status).toBe(200);
    expect(host.fetch).toHaveBeenCalledTimes(1);
  });

  it('still allows loopback requests when strict offline is on', async () => {
    await setStrictOffline(true);
    const host = createHost();
    const wrapped = createPrivacyHttpHost('demo', host);

    const response = await wrapped.fetch('http://localhost:6600/status');

    expect(response.status).toBe(200);
    expect(getPrivacyLog()[0]?.blocked).toBeUndefined();
  });

  it('denies network for an explicit empty permission declaration', async () => {
    const host = createHost();
    const wrapped = createPrivacyHttpHost('demo', host, [], {
      permissionsDeclared: true,
    });

    await expect(
      wrapped.fetch('https://example.com/lyrics'),
    ).rejects.toBeInstanceOf(PluginCapabilityError);
    await expect(
      wrapped.fetch('http://localhost:4120/status'),
    ).rejects.toBeInstanceOf(PluginCapabilityError);
    expect(host.fetch).not.toHaveBeenCalled();
  });
});
