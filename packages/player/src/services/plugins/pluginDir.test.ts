import { describe, expect, it } from 'vitest';

import { isManagedPluginPath, removeManagedPluginInstall } from './pluginDir';

const BASE = '/home/user/.local/share/com.nuclearplayer';
const PLUGINS = `${BASE}/plugins`;

describe('pluginDir', () => {
  it('accepts paths inside the managed plugins directory', async () => {
    await expect(isManagedPluginPath(`${PLUGINS}/demo/1.0.0`)).resolves.toBe(
      true,
    );
    await expect(
      isManagedPluginPath(`${PLUGINS}/demo/1.0.0/../x`),
    ).resolves.toBe(true);
  });

  it('rejects sibling directories sharing the prefix and the plugins dir itself', async () => {
    await expect(
      isManagedPluginPath(`${PLUGINS}-evil/demo/1.0.0`),
    ).resolves.toBe(false);
    await expect(isManagedPluginPath(`${PLUGINS}`)).resolves.toBe(false);
    await expect(isManagedPluginPath(BASE)).resolves.toBe(false);
    await expect(isManagedPluginPath(`${BASE}/other/demo`)).resolves.toBe(
      false,
    );
  });

  it('refuses to remove a path outside app data or the app data root itself', async () => {
    await expect(removeManagedPluginInstall(`${BASE}-evil/x`)).rejects.toThrow(
      /managed plugins directory/,
    );
    await expect(removeManagedPluginInstall(BASE)).rejects.toThrow(
      /managed plugins directory/,
    );
  });
});
