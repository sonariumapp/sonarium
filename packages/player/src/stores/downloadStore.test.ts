import { LazyStore } from '@tauri-apps/plugin-store';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Track } from '@nuclearplayer/model';

import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import {
  getTrackDownloadKey,
  useDownloadStore,
  type DownloadState,
} from './downloadStore';

const makeTrack = (artist: string, title: string): Track => ({
  title,
  artists: [{ name: artist, roles: [] }],
  source: { provider: 'spotify', id: `${artist}-${title}` },
});

describe('downloadStore', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
    useDownloadStore.setState({
      items: {},
      downloadingKeys: {},
      downloadStates: {},
      cancelledKeys: {},
      batchCancelRequested: false,
      isBatchDownloading: false,
      batchProgress: null,
    });
  });

  it('produces unique keys for distinct Cyrillic tracks', () => {
    const plastinki = makeTrack('Дурной Вкус', 'Пластинки');
    const shalandy = makeTrack('Марк Бернес', 'Шаланды полные кефали');
    const sudno = makeTrack('Molchat Doma', 'Судно (Борис Рыжий)');

    const keyPlastinki = getTrackDownloadKey(plastinki);
    const keyShalandy = getTrackDownloadKey(shalandy);
    const keySudno = getTrackDownloadKey(sudno);

    expect(keyPlastinki).not.toBe('_____450b8971');
    expect(keyShalandy).not.toBe('_____450b8971');
    expect(keyPlastinki).not.toBe(keyShalandy);
    expect(keyPlastinki).not.toBe(keySudno);
    expect(keyShalandy).not.toBe(keySudno);
    expect(keyPlastinki).toMatch(/^track_[0-9a-f]{8}$/);
  });

  it('migrates legacy colliding Cyrillic keys on loadFromDisk while preserving fileName', async () => {
    const store = new LazyStore('downloads.json');
    await store.set('items', {
      _____450b8971: {
        key: '_____450b8971',
        fileName: '_____450b8971.m4a',
        title: 'Пластинки',
        artist: 'Дурной Вкус',
        downloadedAtIso: '2026-11-25T10:00:00.000Z',
      },
    });

    await useDownloadStore.getState().loadFromDisk();

    const plastinki = makeTrack('Дурной Вкус', 'Пластинки');
    const otherRussian = makeTrack('Марк Бернес', 'Шаланды полные кефали');
    const expectedKey = getTrackDownloadKey(plastinki);

    const items = useDownloadStore.getState().items;
    expect(items['_____450b8971']).toBeUndefined();
    expect(items[expectedKey]).toBeDefined();
    expect(items[expectedKey].fileName).toBe('_____450b8971.m4a');
    expect(items[expectedKey].key).toBe(expectedKey);
    expect(useDownloadStore.getState().isDownloaded(plastinki)).toBe(true);
    expect(useDownloadStore.getState().isDownloaded(otherRussian)).toBe(false);
  });

  it('dismisses and clears failed download states', () => {
    const track = makeTrack('Failure', 'Test');
    const key = getTrackDownloadKey(track);
    const failed: DownloadState = {
      phase: 'failed',
      track,
      error: 'stream unavailable',
      startedAtIso: '2026-12-05T00:00:00.000Z',
    };

    useDownloadStore.setState({ downloadStates: { [key]: failed } });
    useDownloadStore.getState().dismissFailedDownload(track);
    expect(useDownloadStore.getState().downloadStates[key]).toBeUndefined();

    useDownloadStore.setState({ downloadStates: { [key]: failed } });
    useDownloadStore.getState().clearFailedDownloads();
    expect(useDownloadStore.getState().downloadStates).toEqual({});
  });

  it('clears the failed state before retrying', async () => {
    const track = makeTrack('Retry', 'Test');
    const key = getTrackDownloadKey(track);
    const original = useDownloadStore.getState().downloadTrack;
    let retried = 0;

    useDownloadStore.setState({
      downloadStates: {
        [key]: {
          phase: 'failed',
          track,
          error: 'stream unavailable',
          startedAtIso: '2026-12-05T00:00:00.000Z',
        },
      },
      downloadTrack: async () => {
        retried += 1;
        return true;
      },
    });

    try {
      await useDownloadStore.getState().retryDownload(track);
      expect(retried).toBe(1);
      expect(useDownloadStore.getState().downloadStates[key]).toBeUndefined();
    } finally {
      useDownloadStore.setState({ downloadTrack: original });
    }
  });

  it('restores persisted failed downloads on load', async () => {
    const track = makeTrack('Persisted', 'Failure');
    const key = getTrackDownloadKey(track);
    const failed: DownloadState = {
      phase: 'failed',
      track,
      error: 'stream unavailable',
      startedAtIso: '2026-12-05T00:00:00.000Z',
      finishedAtIso: '2026-12-05T00:00:01.000Z',
    };

    const store = new LazyStore('downloads.json');
    await store.set('failures', { [key]: failed });

    await useDownloadStore.getState().loadFromDisk();

    const restored = useDownloadStore.getState().downloadStates[key];
    expect(restored?.phase).toBe('failed');
    expect(restored?.track.title).toBe('Failure');
    expect(restored?.error).toBe('stream unavailable');
  });

  it('clears active and queued states when a batch is cancelled', async () => {
    const track = makeTrack('Cancel', 'Batch');
    const key = getTrackDownloadKey(track);

    useDownloadStore.setState({
      downloadStates: {
        [key]: {
          phase: 'downloading',
          track,
          startedAtIso: '2026-12-05T00:00:00.000Z',
        },
      },
      downloadingKeys: { [key]: true },
      isBatchDownloading: true,
      batchProgress: { completed: 0, total: 1, failed: 0 },
    });

    await useDownloadStore.getState().cancelBatch();

    const state = useDownloadStore.getState();
    expect(state.downloadStates).toEqual({});
    expect(state.downloadingKeys).toEqual({});
    expect(state.isBatchDownloading).toBe(false);
    expect(state.batchProgress).toBeNull();
    expect(state.batchCancelRequested).toBe(true);
  });
});
