import { beforeEach, describe, expect, it } from 'vitest';

import { useSettingsStore } from '../../stores/settingsStore';
import { createPluginAPI } from './createPluginAPI';
import { PluginCapabilityError } from './pluginPermissions';

describe('createPluginAPI capabilities', () => {
  beforeEach(() => {
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: false });
  });

  it('defaults to deny-all with the none sentinel permission', async () => {
    const api = createPluginAPI('demo', 'Demo', ['none']);

    await expect(
      api.Http.fetch('https://example.com/music'),
    ).rejects.toBeInstanceOf(PluginCapabilityError);
    await expect(
      api.Settings.getGlobal('core.theme.dark'),
    ).rejects.toBeInstanceOf(PluginCapabilityError);
  });

  it('keeps empty permissions as legacy access for registry plugin compatibility', async () => {
    const api = createPluginAPI('demo', 'Demo', []);
    useSettingsStore.setState({
      definitions: {},
      values: { 'core.demo.value': 'ok' },
      loaded: true,
    });

    expect(await api.Settings.getGlobal('core.demo.value')).toBe('ok');
  });

  it('grants declared capabilities', async () => {
    const api = createPluginAPI('demo', 'Demo', ['storage']);

    await api.Settings.setGlobal('core.demo.value', 'ok');
    expect(await api.Settings.getGlobal('core.demo.value')).toBe('ok');
  });
});
