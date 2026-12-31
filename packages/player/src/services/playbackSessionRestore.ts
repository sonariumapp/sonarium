import type { ProviderKind, SettingValue } from '@nuclearplayer/plugin-sdk';

import { useProvidersStore } from '../stores/providersStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import {
  readStoredPlaybackSession,
  restorePlaybackPosition,
} from './playbackPositionPersistence';
import {
  sanitizeActiveProviders,
  type PlaybackSessionSnapshot,
} from './playbackSessionSnapshot';
import { playbackSettings } from './playbackSettings';

const REPEAT_KEY = 'core.playback.repeat';
const SHUFFLE_KEY = 'core.playback.shuffle';
const SHUFFLE_MODE_KEY = 'core.playback.shuffleMode';

const setSettingIfMissing = async (
  key: string,
  value: SettingValue,
  currentValue: SettingValue,
): Promise<boolean> => {
  const store = useSettingsStore.getState();
  if (store.values[key] !== undefined || currentValue === value) {
    return false;
  }
  await store.setValue(key, value);
  return true;
};

/**
 * Apply the preferences captured with the session only when the settings or
 * provider stores have no explicit persisted value yet. Existing stores stay
 * authoritative so a stale session snapshot cannot roll back a later change.
 */
export const applyPlaybackSessionPreferences = async (
  snapshot: PlaybackSessionSnapshot,
): Promise<boolean> => {
  let changed = false;
  if (
    await setSettingIfMissing(
      REPEAT_KEY,
      snapshot.repeatMode,
      playbackSettings.repeatMode,
    )
  ) {
    changed = true;
  }
  if (
    await setSettingIfMissing(
      SHUFFLE_KEY,
      snapshot.shuffleEnabled,
      playbackSettings.shuffleEnabled,
    )
  ) {
    changed = true;
  }
  if (
    await setSettingIfMissing(
      SHUFFLE_MODE_KEY,
      snapshot.shuffleMode,
      playbackSettings.shuffleMode,
    )
  ) {
    changed = true;
  }

  const activeProviders = sanitizeActiveProviders(snapshot.activeProviders);
  const providers = useProvidersStore.getState();
  for (const [kind, providerId] of Object.entries(activeProviders)) {
    if (providers.active[kind]) {
      continue;
    }
    providers.setActive(kind as ProviderKind, providerId);
    changed = true;
  }
  return changed;
};

/**
 * Restore repeat/shuffle and the active provider before the queue loads so a
 * saved shuffle order is accepted by the queue persistence check.
 */
export const restorePlaybackSessionPreferences = async (
  snapshotOverride?: PlaybackSessionSnapshot | null,
): Promise<boolean> => {
  const snapshot =
    snapshotOverride === undefined
      ? await readStoredPlaybackSession()
      : snapshotOverride;
  if (!snapshot) {
    return false;
  }
  return applyPlaybackSessionPreferences(snapshot);
};

/**
 * Restore the durable playback session after the queue has loaded. Position
 * and preferences come from the snapshot, and transport is always restored
 * paused (or stopped) so a killed process cannot start audio on its own.
 */
export const restorePlaybackSession = async (): Promise<boolean> => {
  const snapshot = await readStoredPlaybackSession();
  if (!snapshot) {
    return false;
  }
  const preferencesRestored = await applyPlaybackSessionPreferences(snapshot);
  const positionRestored = await restorePlaybackPosition(snapshot);
  if (positionRestored && snapshot.status !== 'stopped') {
    useSoundStore.setState({ status: 'paused' });
  }
  return preferencesRestored || positionRestored;
};
