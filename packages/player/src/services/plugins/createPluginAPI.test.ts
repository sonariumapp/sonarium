import { beforeEach, describe, expect, it } from 'vitest';

import { useSettingsStore } from '../../stores/settingsStore';
import { createPluginAPI } from './createPluginAPI';
import { PluginCapabilityError } from './pluginPermissions';

describe('createPluginAPI capabilities', () => {
  beforeEach(() => {
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: false });
  });

  it('defaults to deny-all when permissions are declared empty', async () => {
    const api = createPluginAPI('demo', 'Demo', [], {
      permissionsDeclared: true,
    });

    await expect(
      api.Http.fetch('https://example.com/music'),
    ).rejects.toBeInstanceOf(PluginCapabilityError);
    await expect(
      api.Settings.getGlobal('core.theme.dark'),
    ).rejects.toBeInstanceOf(PluginCapabilityError);
  });

  it('grants declared capabilities', async () => {
    const api = createPluginAPI('demo', 'Demo', ['storage']);

    await api.Settings.setGlobal('core.demo.value', 'ok');
    expect(await api.Settings.getGlobal('core.demo.value')).toBe('ok');
  });
});
