import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setSetting } from '../stores/settingsStore';
import { monochromeHost } from './monochromeHost';
import { STRICT_OFFLINE_SETTING_ID } from './privacyGuard';

const { invoke } = vi.hoisted(() => ({
  invoke: vi.fn().mockResolvedValue({}),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const setStrictOffline = (value: boolean): Promise<void> =>
  setSetting(STRICT_OFFLINE_SETTING_ID, value);

const theme = {
  background: '#000',
  foreground: '#fff',
  muted: '#111',
  border: '#222',
  buttonBackground: '#333',
  buttonForeground: '#fff',
};

beforeEach(async () => {
  invoke.mockClear();
  await setStrictOffline(false);
});

describe('monochromeHost', () => {
  it('forwards provider commands when strict offline is off', async () => {
    await monochromeHost.search('meshuggah');

    expect(invoke).toHaveBeenCalledWith('plugin:sonarium-monochrome|search', {
      query: 'meshuggah',
      maxResults: 10,
    });
  });

  it('blocks provider commands before they reach the Kotlin client', async () => {
    await setStrictOffline(true);

    await expect(monochromeHost.search('meshuggah')).rejects.toThrow(
      /strict offline mode/,
    );
    await expect(monochromeHost.getStream('1')).rejects.toThrow(
      /strict offline mode/,
    );
    await expect(monochromeHost.ensureSession()).rejects.toThrow(
      /strict offline mode/,
    );
    await expect(monochromeHost.report('1', 'youtube', false)).rejects.toThrow(
      /strict offline mode/,
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it('forwards reports with the picker source', async () => {
    await monochromeHost.report('12345678901234567', 'youtube', false);

    expect(invoke).toHaveBeenCalledWith('plugin:sonarium-monochrome|report', {
      trackId: '12345678901234567',
      source: 'youtube',
      ok: false,
    });
  });

  it('still passes the challenge theme through while strict offline is on', async () => {
    await setStrictOffline(true);

    await monochromeHost.setChallengeTheme(theme);

    expect(invoke).toHaveBeenCalledWith(
      'plugin:sonarium-monochrome|set_challenge_theme',
      theme,
    );
  });
});
