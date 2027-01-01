import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from '../stores/settingsStore';
import {
  isMediaShieldEnabled,
  MEDIA_SHIELD_SETTING_ID,
} from './mediaPrivacyShield';
import { initNativePrivacyGate } from './nativePrivacyGate';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

describe('media privacy shield', () => {
  beforeEach(() => {
    invoke.mockReset();
    invoke.mockResolvedValue(undefined);
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
    delete (window as unknown as { SonariumAndroid?: unknown }).SonariumAndroid;
  });

  it('defaults to disabled and follows the setting', () => {
    expect(isMediaShieldEnabled()).toBe(false);
    useSettingsStore.setState({
      values: { [MEDIA_SHIELD_SETTING_ID]: true },
    });
    expect(isMediaShieldEnabled()).toBe(true);
    useSettingsStore.setState({
      values: { [MEDIA_SHIELD_SETTING_ID]: false },
    });
    expect(isMediaShieldEnabled()).toBe(false);
  });

  it('treats missing or non-boolean values as disabled', () => {
    useSettingsStore.setState({ values: {} });
    expect(isMediaShieldEnabled()).toBe(false);
    useSettingsStore.setState({
      values: { [MEDIA_SHIELD_SETTING_ID]: 'false' as never },
    });
    expect(isMediaShieldEnabled()).toBe(false);
  });

  it('pushes the setting to the native gate and refreshes the service', async () => {
    const refreshMediaShield = vi.fn();
    (window as unknown as { SonariumAndroid: unknown }).SonariumAndroid = {
      refreshMediaShield,
    };
    useSettingsStore.setState({
      values: { [MEDIA_SHIELD_SETTING_ID]: false },
    });

    await initNativePrivacyGate();
    expect(invoke).toHaveBeenCalledWith('set_media_shield', { enabled: false });
    expect(refreshMediaShield).toHaveBeenCalled();

    invoke.mockClear();
    refreshMediaShield.mockClear();
    useSettingsStore.setState({
      values: { [MEDIA_SHIELD_SETTING_ID]: true },
    });
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('set_media_shield', {
        enabled: true,
      }),
    );
    expect(refreshMediaShield).toHaveBeenCalled();
  });
});
