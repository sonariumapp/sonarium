import { LazyStore } from '@tauri-apps/plugin-store';

import type { SoundStatus } from '@nuclearplayer/hifi';

import { useProvidersStore } from '../stores/providersStore';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import { Logger } from './logger';
import {
  finiteNonNegative,
  LEGACY_DURATION_KEY,
  LEGACY_ITEM_ID_KEY,
  LEGACY_POSITION_KEY,
  migrateLegacyPlaybackSession,
  parsePlaybackSessionSnapshot,
  PLAYBACK_SESSION_KEY,
  PLAYBACK_SESSION_VERSION,
  sanitizeActiveProviders,
  type PlaybackSessionDefaults,
  type PlaybackSessionSnapshot,
} from './playbackSessionSnapshot';
import { playbackSettings } from './playbackSettings';

const STORE_FILE = 'playback.json';
const POSITION_SAVE_INTERVAL_MS = 5_000;

const SESSION_SETTING_KEYS = [
  'core.playback.repeat',
  'core.playback.shuffle',
  'core.playback.shuffleMode',
] as const;

const store = new LazyStore(STORE_FILE);

let started = false;
let dirty = false;
let pendingSnapshot: PlaybackSessionSnapshot | null = null;
let lastWrittenKey = '';
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveChain: Promise<void> = Promise.resolve();
let unsubscribeSound: (() => void) | null = null;
let unsubscribeSettings: (() => void) | null = null;
let unsubscribeProviders: (() => void) | null = null;
let removeLifecycleListeners: (() => void) | null = null;

const currentSessionDefaults = (): PlaybackSessionDefaults => ({
  status: useSoundStore.getState().status,
  repeatMode: playbackSettings.repeatMode,
  shuffleEnabled: playbackSettings.shuffleEnabled,
  shuffleMode: playbackSettings.shuffleMode,
  activeProviders: sanitizeActiveProviders(useProvidersStore.getState().active),
});

const providerKey = (active: Record<string, string>): string =>
  Object.keys(active)
    .sort()
    .map((kind) => `${kind}=${active[kind]}`)
    .join(',');

const snapshotKey = (snapshot: PlaybackSessionSnapshot): string =>
  [
    snapshot.itemId,
    snapshot.positionSeconds.toFixed(2),
    snapshot.durationSeconds?.toFixed(2) ?? '',
    snapshot.status,
    snapshot.repeatMode,
    snapshot.shuffleEnabled,
    snapshot.shuffleMode,
    providerKey(snapshot.activeProviders),
  ].join('|');

const settingsSessionKey = (values: Record<string, unknown>): string =>
  JSON.stringify(SESSION_SETTING_KEYS.map((key) => values[key] ?? null));

type PositionSourceState = {
  src: unknown;
  srcItemId: string | null;
  status: SoundStatus;
  seek: number;
  duration: number;
};

const snapshotFromSoundState = (
  state: PositionSourceState,
): PlaybackSessionSnapshot | null => {
  if (!state.src || !state.srcItemId || !finiteNonNegative(state.seek)) {
    return null;
  }
  const defaults = currentSessionDefaults();
  return {
    version: PLAYBACK_SESSION_VERSION,
    itemId: state.srcItemId,
    positionSeconds: state.seek,
    durationSeconds:
      finiteNonNegative(state.duration) && state.duration > 0
        ? state.duration
        : null,
    status: state.status,
    repeatMode: defaults.repeatMode,
    shuffleEnabled: defaults.shuffleEnabled,
    shuffleMode: defaults.shuffleMode,
    activeProviders: defaults.activeProviders,
  };
};

const captureSnapshot = (): PlaybackSessionSnapshot | null =>
  snapshotFromSoundState(useSoundStore.getState());

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const writeSnapshot = async (
  snapshot: PlaybackSessionSnapshot,
): Promise<void> => {
  await Promise.all([
    store.set(PLAYBACK_SESSION_KEY, snapshot),
    store.set(LEGACY_ITEM_ID_KEY, snapshot.itemId),
    store.set(LEGACY_POSITION_KEY, snapshot.positionSeconds),
    snapshot.durationSeconds !== null
      ? store.set(LEGACY_DURATION_KEY, snapshot.durationSeconds)
      : store.delete(LEGACY_DURATION_KEY),
  ]);
  await store.save();
  lastWrittenKey = snapshotKey(snapshot);
};

export const flushPlaybackPosition = (): Promise<void> => {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const snapshot = pendingSnapshot ?? captureSnapshot();
  pendingSnapshot = null;
  dirty = false;
  if (!snapshot) {
    return saveChain;
  }
  const key = snapshotKey(snapshot);
  if (key === lastWrittenKey) {
    return saveChain;
  }
  saveChain = saveChain
    .then(() => writeSnapshot(snapshot))
    .catch((error) => {
      Logger.playback.warn(
        `Could not persist playback position: ${errorMessage(error)}`,
      );
    });
  return saveChain;
};

const scheduleFlush = (immediate: boolean): void => {
  if (immediate) {
    void flushPlaybackPosition();
    return;
  }
  if (saveTimer !== null) {
    return;
  }
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushPlaybackPosition();
  }, POSITION_SAVE_INTERVAL_MS);
};

const captureAndSchedule = (immediate: boolean): void => {
  const snapshot = captureSnapshot();
  if (!snapshot) {
    return;
  }
  pendingSnapshot = snapshot;
  dirty = dirty || snapshotKey(snapshot) !== lastWrittenKey;
  if (dirty) {
    scheduleFlush(immediate);
  }
};

export const isPlaybackPositionPersistenceStarted = (): boolean => started;

export const stopPlaybackPositionPersistence = (): void => {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  unsubscribeSound?.();
  unsubscribeSound = null;
  unsubscribeSettings?.();
  unsubscribeSettings = null;
  unsubscribeProviders?.();
  unsubscribeProviders = null;
  removeLifecycleListeners?.();
  removeLifecycleListeners = null;
  started = false;
  dirty = false;
  pendingSnapshot = null;
};

export const startPlaybackPositionPersistence = (): void => {
  if (started) {
    return;
  }
  started = true;
  unsubscribeSound = useSoundStore.subscribe((state, prevState) => {
    if (
      state.srcItemId !== prevState.srcItemId ||
      state.src !== prevState.src
    ) {
      // The previous item is no longer mounted. Persist its last known
      // position immediately before tracking the new source so a quick skip
      // does not drop the old item's progress or attribute it to the new one.
      const previous = snapshotFromSoundState(prevState);
      if (previous) {
        pendingSnapshot = previous;
        dirty = dirty || snapshotKey(previous) !== lastWrittenKey;
        void flushPlaybackPosition();
      }
      captureAndSchedule(false);
      return;
    }
    if (state.status !== prevState.status) {
      captureAndSchedule(true);
      return;
    }
    if (state.seekVersion !== prevState.seekVersion) {
      captureAndSchedule(true);
      return;
    }
    if (state.seek !== prevState.seek) {
      captureAndSchedule(false);
    }
  });

  // Repeat/shuffle and active provider changes otherwise wait on their own
  // debounced files; mirror them into the session snapshot right away.
  let previousSettingsKey = settingsSessionKey(
    useSettingsStore.getState().values,
  );
  unsubscribeSettings = useSettingsStore.subscribe((state) => {
    const nextKey = settingsSessionKey(state.values);
    if (nextKey === previousSettingsKey) {
      return;
    }
    previousSettingsKey = nextKey;
    captureAndSchedule(true);
  });
  let previousProviders = useProvidersStore.getState().active;
  unsubscribeProviders = useProvidersStore.subscribe((state) => {
    if (state.active === previousProviders) {
      return;
    }
    previousProviders = state.active;
    captureAndSchedule(true);
  });

  const onHidden = (): void => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      void flushPlaybackPosition();
    }
  };
  const onPageHide = (): void => {
    void flushPlaybackPosition();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    removeLifecycleListeners = () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
    };
  }
};

/**
 * Read the stored session snapshot, migrating legacy position-only files.
 */
export const readStoredPlaybackSession =
  async (): Promise<PlaybackSessionSnapshot | null> => {
    const defaults = currentSessionDefaults();
    try {
      const rawSession = await store.get<unknown>(PLAYBACK_SESSION_KEY);
      const parsed = parsePlaybackSessionSnapshot(rawSession, defaults);
      if (parsed) {
        return parsed;
      }
      const [itemId, positionSeconds, durationSeconds] = await Promise.all([
        store.get<unknown>(LEGACY_ITEM_ID_KEY),
        store.get<unknown>(LEGACY_POSITION_KEY),
        store.get<unknown>(LEGACY_DURATION_KEY),
      ]);
      return migrateLegacyPlaybackSession(
        { itemId, positionSeconds, durationSeconds },
        defaults,
      );
    } catch (error) {
      Logger.playback.warn(
        `Could not read playback session: ${errorMessage(error)}`,
      );
      return null;
    }
  };

/**
 * Restore the saved queue-item position into the sound store (paused/stopped).
 * The next user Play resolves the source with `seek` as startPositionSeconds.
 * Never starts audio on its own and ignores positions for another queue item.
 */
export const restorePlaybackPosition = async (
  snapshotOverride?: PlaybackSessionSnapshot | null,
): Promise<boolean> => {
  const item = useQueueStore.getState().getCurrentItem();
  if (!item) {
    return false;
  }
  const snapshot =
    snapshotOverride === undefined
      ? await readStoredPlaybackSession()
      : snapshotOverride;
  if (!snapshot || snapshot.itemId !== item.id) {
    return false;
  }
  const duration =
    snapshot.durationSeconds !== null && snapshot.durationSeconds > 0
      ? snapshot.durationSeconds
      : 0;
  const clampedPosition =
    duration > 0
      ? Math.min(snapshot.positionSeconds, duration)
      : snapshot.positionSeconds;
  useSoundStore.setState({
    seek: clampedPosition,
    duration,
    seekTarget: undefined,
    seekTargetUrl: null,
  });
  lastWrittenKey = snapshotKey({
    ...snapshot,
    itemId: item.id,
    positionSeconds: clampedPosition,
    durationSeconds: duration > 0 ? duration : null,
  });
  return true;
};

/** Test helper to reset module state and the in-memory store between cases. */
export const resetPlaybackPositionPersistenceForTests =
  async (): Promise<void> => {
    stopPlaybackPositionPersistence();
    await flushPlaybackPosition().catch(() => {});
    lastWrittenKey = '';
    saveChain = Promise.resolve();
    pendingSnapshot = null;
    dirty = false;
  };
