import { invoke } from '@tauri-apps/api/core';

import { useSettingsStore } from '../stores/settingsStore';
import { STRICT_OFFLINE_SETTING_ID } from './privacyGuard';

const isStrictOfflineEnabled = (): boolean =>
  useSettingsStore.getState().getValue(STRICT_OFFLINE_SETTING_ID) === true;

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
        await invoke('set_strict_offline', { enabled: next });
        applied = next;
      }
    } catch (error) {
      // The JS guard still blocks plugin/API HTTP; surface the native failure
      // without breaking settings changes.
      console.warn(
        '[privacy] failed to apply strict offline mode to the native layer',
        error,
      );
    } finally {
      applying = null;
    }
  })();

  return applying;
};

/**
 * Push `core.privacy.strictOffline` into the Rust network gate at startup and
 * whenever the setting changes. The native layer reads the same persisted
 * setting on launch, so this is mainly for live toggles.
 */
export const initNativeOfflineGate = async (): Promise<void> => {
  await applyNativeFlag(isStrictOfflineEnabled());

  useSettingsStore.subscribe(() => {
    void applyNativeFlag(isStrictOfflineEnabled());
  });
};
