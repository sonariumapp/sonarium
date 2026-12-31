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

const sanitizeQueueItem = (value: unknown, index: number): QueueItem | null => {
  if (!isRecord(value)) {
    return null;
  }
  const wrapped = 'track' in value;
  const track = sanitizeTrack(wrapped ? value.track : value);
  if (!track) {
    return null;
  }
  let id: string;
  if (typeof value.id === 'string' && value.id) {
    id = value.id;
  } else if (wrapped && value.id !== undefined && value.id !== null) {
    return null;
  } else {
    id = `legacy-queue-${index}`;
  }
  const origin =
    value.origin === 'user' || value.origin === 'smart'
      ? value.origin
      : undefined;
  return {
    id,
    track,
    status: 'idle',
    addedAtIso:
      typeof value.addedAtIso === 'string' && value.addedAtIso
        ? value.addedAtIso
        : new Date().toISOString(),
    ...(origin ? { origin } : {}),
  };
};

const readQueueValue = async (key: string): Promise<unknown> => {
  const value = await store.get<unknown>(`queue.${key}`);
  if (value != null) {
    return value;
  }
  return store.get<unknown>(key);
};

const loadPlayOrder = async (
  state: Pick<QueueStore, 'items' | 'currentIndex'>,
  rawPlayOrder: unknown,
  rawCursor: unknown,
  rawTail: unknown,
) => {
  if (!playbackSettings.shuffleEnabled) {
    return { playOrder: [], playCursor: 0, playNextTailId: null };
  }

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

type PersistedQueueState = Pick<
  QueueStore,
  'items' | 'currentIndex' | 'playOrder' | 'playCursor' | 'playNextTailId'
>;

let lastSaved: PersistedQueueState | null = null;

const saveToDisk = async (get: () => QueueStore): Promise<void> => {
  try {
    const state = get();
    const next: PersistedQueueState = {
      items: state.items,
      currentIndex: state.currentIndex,
      playOrder: state.playOrder,
      playCursor: state.playCursor,
      playNextTailId: state.playNextTailId,
    };
    const writes: Promise<void>[] = [];
    if (!lastSaved || lastSaved.items !== next.items) {
      writes.push(store.set('queue.items', next.items));
    }
    if (!lastSaved || lastSaved.currentIndex !== next.currentIndex) {
      writes.push(store.set('queue.currentIndex', next.currentIndex));
    }
    if (!lastSaved || lastSaved.playOrder !== next.playOrder) {
      writes.push(store.set('queue.playOrder', next.playOrder));
    }
    if (!lastSaved || lastSaved.playCursor !== next.playCursor) {
      writes.push(store.set('queue.playCursor', next.playCursor));
    }
    if (!lastSaved || lastSaved.playNextTailId !== next.playNextTailId) {
      writes.push(store.set('queue.playNextTailId', next.playNextTailId));
    }
    if (writes.length > 0) {
      await Promise.all(writes);
      await store.save();
    }
    lastSaved = next;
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

export const resetQueuePersistenceForTests = (): void => {
  lastSaved = null;
  pendingGet = null;
  latestSave = Promise.resolve();
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
};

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

/** Test helper to reset module-level save tracking between store resets. */
export const resetQueuePersistenceForTests = (): void => {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  pendingGet = null;
  lastSaved = null;
  latestSave = Promise.resolve();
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
      const shuffleEnabled = playbackSettings.shuffleEnabled;
      const [rawItemsValue, rawIndex, rawPlayOrder, rawCursor, rawTail] =
        await Promise.all([
          readQueueValue('items'),
          readQueueValue('currentIndex'),
          shuffleEnabled ? readQueueValue('playOrder') : null,
          shuffleEnabled ? readQueueValue('playCursor') : null,
          shuffleEnabled ? readQueueValue('playNextTailId') : null,
        ]);
      let rawItems = rawItemsValue;
      if (rawItems == null) {
        const legacyQueue = await store.get<unknown>('queue');
        rawItems =
          isRecord(legacyQueue) && Array.isArray(legacyQueue.items)
            ? legacyQueue.items
            : legacyQueue;
      }
      const items = Array.isArray(rawItems)
        ? rawItems
            .map((item, index) => sanitizeQueueItem(item, index))
            .filter((item): item is QueueItem => item !== null)
        : [];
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
      const playOrderState = await loadPlayOrder(
        loadedQueue,
        rawPlayOrder,
        rawCursor,
        rawTail,
      );

      set({
        ...loadedQueue,
        ...playOrderState,
        isReady: true,
        isLoading: false,
      });
      lastSaved = {
        items: resetItems,
        currentIndex,
        ...playOrderState,
      };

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
