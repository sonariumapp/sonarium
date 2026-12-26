import { LazyStore } from '@tauri-apps/plugin-store';

import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';
import { Logger } from './logger';

const STORE_FILE = 'playback.json';
const POSITION_SAVE_INTERVAL_MS = 5_000;
const ITEM_ID_KEY = 'playback.itemId';
const POSITION_KEY = 'playback.positionSeconds';
const DURATION_KEY = 'playback.durationSeconds';

type PositionSnapshot = {
  itemId: string;
  positionSeconds: number;
  durationSeconds: number | null;
};

const store = new LazyStore(STORE_FILE);

let started = false;
let dirty = false;
let pendingSnapshot: PositionSnapshot | null = null;
let lastWrittenKey = '';
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveChain: Promise<void> = Promise.resolve();
let unsubscribeSound: (() => void) | null = null;
let removeLifecycleListeners: (() => void) | null = null;

const finiteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const snapshotKey = (snapshot: PositionSnapshot): string =>
  `${snapshot.itemId}:${snapshot.positionSeconds.toFixed(2)}:${snapshot.durationSeconds?.toFixed(2) ?? ''}`;

type PositionSourceState = {
  src: unknown;
  srcItemId: string | null;
  seek: number;
  duration: number;
};

const snapshotFromSoundState = (
  state: PositionSourceState,
): PositionSnapshot | null => {
  if (!state.src || !state.srcItemId || !finiteNonNegative(state.seek)) {
    return null;
  }
  return {
    itemId: state.srcItemId,
    positionSeconds: state.seek,
    durationSeconds:
      finiteNonNegative(state.duration) && state.duration > 0
        ? state.duration
        : null,
  };
};

const captureSnapshot = (): PositionSnapshot | null =>
  snapshotFromSoundState(useSoundStore.getState());

const writeSnapshot = async (snapshot: PositionSnapshot): Promise<void> => {
  await store.set(ITEM_ID_KEY, snapshot.itemId);
  await store.set(POSITION_KEY, snapshot.positionSeconds);
  if (snapshot.durationSeconds !== null) {
    await store.set(DURATION_KEY, snapshot.durationSeconds);
  } else {
    await store.delete(DURATION_KEY);
  }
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
        `Could not persist playback position: ${
          error instanceof Error ? error.message : String(error)
        }`,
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
      captureAndSchedule(
        state.status !== 'playing' || prevState.status === 'paused',
      );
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
 * Restore the saved queue-item position into the sound store (paused/stopped).
 * The next user Play resolves the source with `seek` as startPositionSeconds.
 * Never starts audio on its own and ignores positions for another queue item.
 */
export const restorePlaybackPosition = async (): Promise<boolean> => {
  const item = useQueueStore.getState().getCurrentItem();
  if (!item) {
    return false;
  }
  const savedItemId = await store.get<string>(ITEM_ID_KEY);
  if (savedItemId !== item.id) {
    return false;
  }
  const position = await store.get<number>(POSITION_KEY);
  if (!finiteNonNegative(position)) {
    return false;
  }
  const rawDuration = await store.get<number>(DURATION_KEY);
  const duration =
    finiteNonNegative(rawDuration) && rawDuration > 0 ? rawDuration : 0;
  const clampedPosition =
    duration > 0 ? Math.min(position, duration) : position;
  useSoundStore.setState({
    seek: clampedPosition,
    duration,
    seekTarget: undefined,
    seekTargetUrl: null,
  });
  lastWrittenKey = snapshotKey({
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
