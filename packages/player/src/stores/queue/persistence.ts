import { LazyStore } from '@tauri-apps/plugin-store';
import { StateCreator } from 'zustand';

import type { QueueItem } from '@nuclearplayer/model';
import { stripResolutionState } from '@nuclearplayer/model';

import { Logger } from '../../services/logger';
import { playbackSettings } from '../../services/playbackSettings';
import { shufflePickForItems } from '../../services/shufflePlayCounts';
import { errorMessage } from '../../utils/errorMessage';
import { isRecord, sanitizeTrack } from '../../utils/persistedData';
import { PlayOrder } from './playOrder';
import type { QueueStore } from './types';

const QUEUE_FILE = 'queue.json';
const store = new LazyStore(QUEUE_FILE);

const isPlayOrder = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === 'string');

const sanitizeQueueItem = (value: unknown): QueueItem | null => {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) {
    return null;
  }
  const track = sanitizeTrack(value.track);
  if (!track) {
    return null;
  }
  const origin =
    value.origin === 'user' || value.origin === 'smart'
      ? value.origin
      : undefined;
  return {
    id: value.id,
    track,
    status: 'idle',
    addedAtIso:
      typeof value.addedAtIso === 'string' && value.addedAtIso
        ? value.addedAtIso
        : new Date().toISOString(),
    ...(origin ? { origin } : {}),
  };
};

const loadPlayOrder = async (
  state: Pick<QueueStore, 'items' | 'currentIndex'>,
) => {
  if (!playbackSettings.shuffleEnabled) {
    return { playOrder: [], playCursor: 0, playNextTailId: null };
  }

  const rawPlayOrder = await store.get<unknown>('queue.playOrder');
  const playOrder = isPlayOrder(rawPlayOrder) ? rawPlayOrder : [];
  const itemIdSet = new Set(state.items.map((item) => item.id));
  const currentItemId = state.items[state.currentIndex]?.id;
  const isValidPlayOrder =
    playOrder.length === state.items.length &&
    new Set(playOrder).size === playOrder.length &&
    playOrder.every((id) => itemIdSet.has(id));
  if (!isValidPlayOrder) {
    const shuffled = PlayOrder.fromQueue(
      state.items,
      state.currentIndex,
    ).shuffle(shufflePickForItems(state.items, currentItemId));
    return {
      playOrder: shuffled.itemIds,
      playCursor: shuffled.cursor,
      playNextTailId: shuffled.playNextTailId,
    };
  }

  const rawCursor = await store.get<unknown>('queue.playCursor');
  const storedCursor =
    typeof rawCursor === 'number' &&
    Number.isInteger(rawCursor) &&
    rawCursor >= 0 &&
    rawCursor < playOrder.length
      ? rawCursor
      : null;
  // The queue selection is authoritative. Repair a cursor that does not point
  // at the restored current item instead of leaving the shuffle order out of
  // sync with the current track.
  const currentSlot = currentItemId ? playOrder.indexOf(currentItemId) : -1;
  const playCursor =
    currentSlot === -1
      ? (storedCursor ?? 0)
      : storedCursor !== null && playOrder[storedCursor] === currentItemId
        ? storedCursor
        : currentSlot;

  const rawTail = await store.get<unknown>('queue.playNextTailId');
  const playNextTailId =
    typeof rawTail === 'string' && playOrder.includes(rawTail) ? rawTail : null;
  return { playOrder, playCursor, playNextTailId };
};

// Blob URLs die with the WebView that created them. Keeping one in a queue
// loaded from disk would either fail silently or resolve the same title from a
// provider and play the wrong song.
const dropDeadBlobSources = (track: QueueItem['track']): QueueItem['track'] => {
  const next = { ...track };
  const candidates = Array.isArray(track.streamCandidates)
    ? track.streamCandidates
    : [];
  const remaining = candidates.filter(
    (candidate) => !candidate?.stream?.url?.startsWith('blob:'),
  );
  if (remaining.length > 0) {
    next.streamCandidates = remaining;
  } else {
    delete next.streamCandidates;
  }
  if (next.localFile?.fileUri?.startsWith('blob:')) {
    delete next.localFile;
  }
  return next;
};

const saveToDisk = async (get: () => QueueStore): Promise<void> => {
  try {
    const state = get();
    await store.set('queue.items', state.items);
    await store.set('queue.currentIndex', state.currentIndex);
    await store.set('queue.playOrder', state.playOrder);
    await store.set('queue.playCursor', state.playCursor);
    await store.set('queue.playNextTailId', state.playNextTailId);
    await store.save();
  } catch (error) {
    Logger.queue.error(`Failed to save queue: ${errorMessage(error)}`);
  }
};

const SAVE_DEBOUNCE_MS = 250;

let latestSave = Promise.resolve();
let pendingGet: (() => QueueStore) | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

const flushPendingSave = (): Promise<void> => {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!pendingGet) {
    return latestSave;
  }
  const get = pendingGet;
  pendingGet = null;
  latestSave = latestSave.then(() => saveToDisk(get));
  return latestSave;
};

export const queueSaved = (): Promise<void> => flushPendingSave();

let lifecycleStarted = false;

const onVisibilityChange = (): void => {
  if (
    typeof document !== 'undefined' &&
    document.visibilityState === 'hidden'
  ) {
    void flushPendingSave();
  }
};

const onPageHide = (): void => {
  void flushPendingSave();
};

export const isQueuePersistenceStarted = (): boolean => lifecycleStarted;

export const startQueuePersistence = (): void => {
  if (lifecycleStarted || typeof document === 'undefined') {
    return;
  }
  lifecycleStarted = true;
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);
};

/**
 * Stop lifecycle flushing without writing a pending snapshot. Used before a
 * backup restore reloads the WebView so the pre-restore queue cannot overwrite
 * the restored queue.json.
 */
export const stopQueuePersistence = (): void => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('pagehide', onPageHide);
  }
  lifecycleStarted = false;
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  pendingGet = null;
};

const scheduleSave = (get: () => QueueStore): void => {
  pendingGet = get;
  if (saveTimer !== null) {
    return;
  }
  // Rapid next/previous taps only change the cursor and play order. Persist
  // the latest snapshot once instead of rewriting the whole queue for every
  // tap; queueSaved() flushes immediately for tests and app teardown.
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushPendingSave();
  }, SAVE_DEBOUNCE_MS);
};

export const withPersistence = <T extends unknown[]>(
  get: () => QueueStore,
  fn: (...args: T) => void,
): ((...args: T) => void) => {
  return (...args: T) => {
    fn(...args);
    scheduleSave(get);
  };
};

export const persistQueue = (get: () => QueueStore): void => {
  scheduleSave(get);
};

export const createPersistenceSlice: StateCreator<
  QueueStore,
  [],
  [],
  Pick<QueueStore, 'loadFromDisk'>
> = (set) => ({
  loadFromDisk: async () => {
    set({ isLoading: true });
    try {
      const rawItems = await store.get<unknown>('queue.items');
      const items = Array.isArray(rawItems)
        ? rawItems
            .map(sanitizeQueueItem)
            .filter((item): item is QueueItem => item !== null)
        : [];
      const rawIndex = await store.get<unknown>('queue.currentIndex');
      const currentIndex =
        typeof rawIndex === 'number' &&
        Number.isInteger(rawIndex) &&
        rawIndex >= 0 &&
        rawIndex < items.length
          ? rawIndex
          : 0;

      const resetItems = items.map((item) => ({
        ...item,
        status: 'idle' as const,
        error: undefined,
        track: dropDeadBlobSources(stripResolutionState(item.track)),
      }));

      const loadedQueue = { items: resetItems, currentIndex };

      set({
        ...loadedQueue,
        ...(await loadPlayOrder(loadedQueue)),
        isReady: true,
        isLoading: false,
      });

      Logger.queue.info(`Loaded ${resetItems.length} items from disk`);
    } catch (error) {
      Logger.queue.warn(
        `Failed to load queue; starting with an empty queue: ${errorMessage(error)}`,
      );
      set({
        items: [],
        currentIndex: 0,
        playOrder: [],
        playCursor: 0,
        playNextTailId: null,
        isReady: true,
        isLoading: false,
      });
    }
  },
});
