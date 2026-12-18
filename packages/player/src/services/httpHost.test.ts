import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setSetting } from '../stores/settingsStore';
import { clearProviderCache, httpHost } from './httpHost';
import { STRICT_OFFLINE_SETTING_ID, StrictOfflineError } from './privacyGuard';

const { invoke } = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const setStrictOffline = (value: boolean): Promise<void> =>
  setSetting(STRICT_OFFLINE_SETTING_ID, value);

describe('httpHost', () => {
  beforeEach(async () => {
    invoke.mockReset();
    clearProviderCache();
    await setStrictOffline(false);
  });

  it('blocks remote requests in strict offline mode before invoking native http', async () => {
    await setStrictOffline(true);

    await expect(
      httpHost.fetch('https://api.deezer.com/search?q=sonarium'),
    ).rejects.toBeInstanceOf(StrictOfflineError);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('still allows loopback requests in strict offline mode', async () => {
    await setStrictOffline(true);
    invoke.mockResolvedValue({ status: 200, headers: {}, body: '{}' });

    await expect(
      httpHost.fetch('http://127.0.0.1:6600/status'),
    ).resolves.toMatchObject({ status: 200 });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('forwards and caches GET responses when strict offline is off', async () => {
    invoke.mockResolvedValue({ status: 200, headers: {}, body: '{}' });

    await httpHost.fetch('https://apiv2.monochrome.st/default/search?q=a');
    await httpHost.fetch('https://apiv2.monochrome.st/default/search?q=a');

    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
