import { invoke } from '@tauri-apps/api/core';

import { useSettingsStore } from '../stores/settingsStore';
import { isMediaShieldEnabled } from './mediaPrivacyShield';

const refreshNativeService = (): void => {
  try {
    const android = (
      window as unknown as {
        SonariumAndroid?: { refreshMediaShield?: () => void };
      }
    ).SonariumAndroid;
    android?.refreshMediaShield?.();
  } catch {
    // bridge unavailable during reload/tests
  }
};

let requested: boolean | null = null;
let applied: boolean | null = null;
let applying: Promise<void> | null = null;

const applyNativeFlag = (enabled: boolean): Promise<void> => {
  requested = enabled;
  if (applying) {
    return applying;
  }

  applying = (async () => {
    try {
      while (requested !== null && requested !== applied) {
        const next = requested;
        await invoke('set_media_shield', { enabled: next });
        applied = next;
        refreshNativeService();
      }
    } catch (error) {
      console.warn(
        '[privacy] failed to apply media privacy shield to the native layer',
        error,
      );
    } finally {
      applying = null;
    }
  })();

  return applying;
};

/**
 * Push `core.privacy.mediaShield` into the Rust/native shield gate at startup
 * and whenever the setting changes, then ask the Android media service to
 * re-publish or hide metadata without restarting playback.
 */
export const initNativePrivacyGate = async (): Promise<void> => {
  await applyNativeFlag(isMediaShieldEnabled());
  refreshNativeService();

  useSettingsStore.subscribe(() => {
    void applyNativeFlag(isMediaShieldEnabled());
  });
};
