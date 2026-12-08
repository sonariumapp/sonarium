import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HttpHost } from '@nuclearplayer/plugin-sdk';

import { setSetting } from '../stores/settingsStore';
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

  it('still allows loopback requests when strict offline is on', async () => {
    await setStrictOffline(true);
    const host = createHost();
    const wrapped = createPrivacyHttpHost('demo', host);

    const response = await wrapped.fetch('http://localhost:6600/status');

    expect(response.status).toBe(200);
    expect(getPrivacyLog()[0]?.blocked).toBeUndefined();
  });
});
