import { invoke } from '@tauri-apps/api/core';

import { useDownloadStore } from '../stores/downloadStore';
import { useFavoritesStore } from '../stores/favoritesStore';
import { usePlaylistStore } from '../stores/playlistStore';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';

export type AutoRestoreResult = {
  restored: boolean;
  files: number;
  bytes: number;
  snapshot: string | null;
};

const SNAPSHOT_START_DELAY_MS = 5_000;
const SNAPSHOT_CHANGE_DELAY_MS = 10_000;

let started = false;
let snapshotTimer: ReturnType<typeof setTimeout> | null = null;
let snapshotInFlight = false;
let snapshotPending = false;
let cleanupListeners: (() => void) | null = null;

export const restoreAutoSnapshotIfNeeded =
  async (): Promise<AutoRestoreResult> => {
    try {
      const result = await invoke<Partial<AutoRestoreResult>>(
        'backup_snapshot_restore_if_needed',
      );
      return {
        restored: Boolean(result?.restored),
        files: Number(result?.files ?? 0),
        bytes: Number(result?.bytes ?? 0),
        snapshot: result?.snapshot ?? null,
      };
    } catch (error) {
      console.warn('Could not check automatic snapshot', error);
      return { restored: false, files: 0, bytes: 0, snapshot: null };
    }
  };

const scheduleAutoSnapshot = (delay = SNAPSHOT_CHANGE_DELAY_MS) => {
  if (!started) {
    return;
  }
  if (snapshotTimer !== null) {
    clearTimeout(snapshotTimer);
  }
  snapshotTimer = setTimeout(() => {
    snapshotTimer = null;
    void createAutoSnapshot();
  }, delay);
};

export const createAutoSnapshot = async (): Promise<void> => {
  if (snapshotInFlight) {
    snapshotPending = true;
    return;
  }
  snapshotInFlight = true;
  try {
    await invoke('backup_snapshot_create');
  } catch (error) {
    console.warn('Could not create automatic snapshot', error);
  } finally {
    snapshotInFlight = false;
    if (snapshotPending) {
      snapshotPending = false;
      scheduleAutoSnapshot();
    }
  }
};

export const startAutoSnapshots = (): void => {
  if (started || typeof window === 'undefined') {
    return;
  }
  started = true;
  const unsubscribers: Array<() => void> = [];

  unsubscribers.push(
    useFavoritesStore.subscribe((state, previous) => {
      if (
        state.tracks !== previous.tracks ||
        state.albums !== previous.albums ||
        state.artists !== previous.artists
      ) {
        scheduleAutoSnapshot();
      }
    }),
  );
  unsubscribers.push(
    usePlaylistStore.subscribe((state, previous) => {
      if (
        state.index !== previous.index ||
        state.playlists !== previous.playlists
      ) {
        scheduleAutoSnapshot();
      }
    }),
  );
  unsubscribers.push(
    useQueueStore.subscribe((state, previous) => {
      if (
        state.items !== previous.items ||
        state.currentIndex !== previous.currentIndex
      ) {
        scheduleAutoSnapshot();
      }
    }),
  );
  unsubscribers.push(
    useDownloadStore.subscribe((state, previous) => {
      if (state.items !== previous.items) {
        scheduleAutoSnapshot();
      }
    }),
  );
  unsubscribers.push(
    useSettingsStore.subscribe((state, previous) => {
      if (state.values !== previous.values) {
        scheduleAutoSnapshot();
      }
    }),
  );

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      void createAutoSnapshot();
    }
  };
  const onPageHide = () => {
    void createAutoSnapshot();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  window.addEventListener('pagehide', onPageHide);

  cleanupListeners = () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    window.removeEventListener('pagehide', onPageHide);
    if (snapshotTimer !== null) {
      clearTimeout(snapshotTimer);
      snapshotTimer = null;
    }
    snapshotPending = false;
    started = false;
    cleanupListeners = null;
  };

  scheduleAutoSnapshot(SNAPSHOT_START_DELAY_MS);
};

export const stopAutoSnapshots = (): void => {
  cleanupListeners?.();
};
