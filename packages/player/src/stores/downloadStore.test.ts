import { readDir, remove, stat, writeTextFile } from '@tauri-apps/plugin-fs';
import { LazyStore } from '@tauri-apps/plugin-store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Track } from '@nuclearplayer/model';

import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import {
  getTrackDownloadKey,
  useDownloadStore,
  type DownloadState,
} from './downloadStore';

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppData: '/home/user/.local/share/com.nuclearplayer' },
  readDir: vi.fn(),
  readFile: vi.fn(),
  remove: vi.fn(),
  stat: vi.fn(),
  writeTextFile: vi.fn(),
}));

const { downloadFileMock, cancelDownloadMock, fetchLyricsMock } = vi.hoisted(
  () => ({
    downloadFileMock: vi.fn(),
    cancelDownloadMock: vi.fn(),
    fetchLyricsMock: vi.fn(),
  }),
);

vi.mock('../services/tauri/commands', () => ({
  downloadFile: downloadFileMock,
  cancelDownload: cancelDownloadMock,
}));

vi.mock('../services/mobileLyrics', () => ({
  fetchMobileLyrics: fetchLyricsMock,
}));

const statMock = vi.mocked(stat);
const readDirMock = vi.mocked(readDir);
const removeMock = vi.mocked(remove);
const writeTextFileMock = vi.mocked(writeTextFile);

type FileInfo = Awaited<ReturnType<typeof stat>>;
const fileInfo = (size: number) => ({ size }) as unknown as FileInfo;

const makeTrack = (artist: string, title: string): Track => ({
  title,
  artists: [{ name: artist, roles: [] }],
  source: { provider: 'spotify', id: `${artist}-${title}` },
});

const makeDownloadableTrack = (artist: string, title: string): Track => {
  const track = makeTrack(artist, title);
  return {
    ...track,
    streamCandidates: [
      {
        id: `${artist}-${title}-candidate`,
        title,
        durationMs: 1000,
        failed: false,
        lastResolvedAtIso: new Date().toISOString(),
        source: { provider: 'spotify', id: `${artist}-${title}` },
        stream: {
          url: 'https://example.com/audio.m4a',
          protocol: 'https',
          container: 'm4a',
          source: { provider: 'spotify', id: `${artist}-${title}` },
        },
      },
    ],
  };
};

const downloadedInfo = (
  track: Track,
  overrides: Record<string, unknown> = {},
) => {
  const key = getTrackDownloadKey(track);
  return {
    key,
    fileName: `${key}.m4a`,
    title: track.title,
    artist: track.artists?.[0]?.name ?? 'Unknown Artist',
    fileSize: 1024,
    downloadedAtIso: '2026-12-06T00:00:00.000Z',
    ...overrides,
  };
};

describe('downloadStore', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
    vi.clearAllMocks();
    statMock.mockResolvedValue(fileInfo(1024));
    readDirMock.mockResolvedValue([]);
    removeMock.mockResolvedValue(undefined);
    writeTextFileMock.mockResolvedValue(undefined);
    downloadFileMock.mockResolvedValue(undefined);
    cancelDownloadMock.mockResolvedValue(true);
    fetchLyricsMock.mockResolvedValue(null);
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

  it('does not keep a cancelled flag that blocks a later download', async () => {
    const track = makeDownloadableTrack('Stale', 'Cancel');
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
    expect(useDownloadStore.getState().cancelledKeys[key]).toBe(true);

    await expect(
      useDownloadStore.getState().downloadTrack(track),
    ).resolves.toBe(true);
    expect(useDownloadStore.getState().isDownloaded(track)).toBe(true);
    expect(useDownloadStore.getState().cancelledKeys[key]).toBeUndefined();
  });

  it('cancels an in-flight download when clearing all downloads and does not resurrect it', async () => {
    const track = makeDownloadableTrack('Clear', 'Race');
    const key = getTrackDownloadKey(track);
    let resolveDownload: (() => void) | undefined;
    downloadFileMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveDownload = resolve;
        }),
    );

    const downloadPromise = useDownloadStore.getState().downloadTrack(track);
    await vi.waitFor(() => {
      expect(downloadFileMock).toHaveBeenCalledTimes(1);
    });
    const clearPromise = useDownloadStore.getState().clearAllDownloads();
    resolveDownload?.();
    await Promise.all([downloadPromise, clearPromise]);

    const state = useDownloadStore.getState();
    expect(state.items[key]).toBeUndefined();
    expect(state.isDownloaded(track)).toBe(false);
    expect(state.downloadStates[key]).toBeUndefined();
    expect(cancelDownloadMock).toHaveBeenCalledWith(key);
  });

  it('clears failed and active state even when no completed downloads remain', async () => {
    const track = makeTrack('Only', 'Failed');
    const key = getTrackDownloadKey(track);
    useDownloadStore.setState({
      downloadStates: {
        [key]: {
          phase: 'failed',
          track,
          error: 'boom',
          startedAtIso: '2026-12-05T00:00:00.000Z',
        },
      },
    });

    await useDownloadStore.getState().clearAllDownloads();

    expect(useDownloadStore.getState().downloadStates).toEqual({});
  });

  it('does not mark a removed download as failed when play-time verification finishes late', async () => {
    const track = makeTrack('Removed', 'Verify');
    const key = getTrackDownloadKey(track);
    let rejectStat: ((error: Error) => void) | undefined;
    statMock.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectStat = reject;
        }) as ReturnType<typeof stat>,
    );
    useDownloadStore.setState({
      items: { [key]: downloadedInfo(track) },
    });

    const verifyPromise = useDownloadStore
      .getState()
      .getPlayableDownload(track);
    await useDownloadStore.getState().removeDownload(track);
    rejectStat?.(new Error('ENOENT'));
    await expect(verifyPromise).resolves.toBeUndefined();

    const state = useDownloadStore.getState();
    expect(state.items[key]).toBeUndefined();
    expect(state.downloadStates[key]).toBeUndefined();
  });

  it('does not reconcile a download removed while its file check was pending', async () => {
    const track = makeTrack('Reconcile', 'Race');
    const key = getTrackDownloadKey(track);
    const info = downloadedInfo(track);
    let rejectStat: ((error: Error) => void) | undefined;
    statMock.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectStat = reject;
        }) as ReturnType<typeof stat>,
    );
    useDownloadStore.setState({ items: { [key]: info } });

    const reconcilePromise = useDownloadStore.getState().reconcileDownloads();
    await useDownloadStore.getState().removeDownload(track);
    rejectStat?.(new Error('ENOENT'));
    await reconcilePromise;

    const state = useDownloadStore.getState();
    expect(state.items[key]).toBeUndefined();
    expect(state.downloadStates[key]).toBeUndefined();
  });

  describe('integrity reconciliation', () => {
    const seededTrack = makeTrack('Trivium', 'Ascendancy');
    const seededKey = getTrackDownloadKey(seededTrack);

    const seedItem = async (overrides: Record<string, unknown> = {}) => {
      const store = new LazyStore('downloads.json');
      const info = downloadedInfo(seededTrack, overrides);
      await store.set('items', { [seededKey]: info });
      await useDownloadStore.getState().loadFromDisk();
      return info;
    };

    it('keeps a download whose file exists and is complete', async () => {
      await seedItem();
      await useDownloadStore.getState().reconcileDownloads();

      expect(useDownloadStore.getState().items[seededKey]).toBeDefined();
      expect(
        useDownloadStore.getState().downloadStates[seededKey],
      ).toBeUndefined();
      expect(useDownloadStore.getState().isDownloaded(seededTrack)).toBe(true);
    });

    it('clears stale metadata when the local file is missing', async () => {
      await seedItem();
      statMock.mockRejectedValue(new Error('ENOENT'));

      await useDownloadStore.getState().reconcileDownloads();

      expect(useDownloadStore.getState().items[seededKey]).toBeUndefined();
      expect(useDownloadStore.getState().isDownloaded(seededTrack)).toBe(false);
      const failed = useDownloadStore.getState().downloadStates[seededKey];
      expect(failed?.phase).toBe('failed');
      expect(failed?.error).toMatch(/missing/i);
      expect(failed?.track.title).toBe('Ascendancy');
    });

    it('clears metadata and removes the file when its size no longer matches', async () => {
      await seedItem();
      statMock.mockResolvedValue(fileInfo(512));

      await useDownloadStore.getState().reconcileDownloads();

      expect(useDownloadStore.getState().items[seededKey]).toBeUndefined();
      expect(removeMock).toHaveBeenCalledWith(
        `downloads/${seededKey}.m4a`,
        expect.objectContaining({ baseDir: expect.any(String) }),
      );
    });

    it('removes leftover .part files and never records them as downloads', async () => {
      readDirMock.mockResolvedValue([
        { name: `${seededKey}.part`, isDirectory: false },
      ] as Awaited<ReturnType<typeof readDir>>);

      await useDownloadStore.getState().reconcileDownloads();

      expect(removeMock).toHaveBeenCalledWith(
        `downloads/${seededKey}.part`,
        expect.objectContaining({ baseDir: expect.any(String) }),
      );
      expect(useDownloadStore.getState().items).toEqual({});
      expect(useDownloadStore.getState().isDownloaded(seededTrack)).toBe(false);
    });

    it('keeps the .part file of an active download', async () => {
      readDirMock.mockResolvedValue([
        { name: `${seededKey}.part`, isDirectory: false },
      ] as Awaited<ReturnType<typeof readDir>>);
      useDownloadStore.setState({
        downloadingKeys: { [seededKey]: true },
      });

      await useDownloadStore.getState().reconcileDownloads();

      expect(removeMock).not.toHaveBeenCalled();
    });

    it('drops a stale download at play time instead of returning it', async () => {
      useDownloadStore.setState({
        items: { [seededKey]: downloadedInfo(seededTrack) },
      });
      statMock.mockRejectedValue(new Error('ENOENT'));

      const playable = await useDownloadStore
        .getState()
        .getPlayableDownload(seededTrack);

      expect(playable).toBeUndefined();
      expect(useDownloadStore.getState().items[seededKey]).toBeUndefined();
      expect(useDownloadStore.getState().downloadStates[seededKey]?.phase).toBe(
        'failed',
      );
    });

    it('returns a valid file at play time without touching the download', async () => {
      const info = downloadedInfo(seededTrack);
      useDownloadStore.setState({ items: { [seededKey]: info } });

      const playable = await useDownloadStore
        .getState()
        .getPlayableDownload(seededTrack);

      expect(playable).toEqual(info);
      expect(useDownloadStore.getState().items[seededKey]).toEqual(info);
      expect(
        useDownloadStore.getState().downloadStates[seededKey],
      ).toBeUndefined();
      expect(removeMock).not.toHaveBeenCalled();
    });

    it('never plays a .part file even when the index points at it', async () => {
      useDownloadStore.setState({
        items: {
          [seededKey]: downloadedInfo(seededTrack, {
            fileName: `${seededKey}.part`,
          }),
        },
      });

      const playable = await useDownloadStore
        .getState()
        .getPlayableDownload(seededTrack);

      expect(playable).toBeUndefined();
      expect(useDownloadStore.getState().items[seededKey]).toBeUndefined();
      expect(
        useDownloadStore.getState().downloadStates[seededKey],
      ).toMatchObject({ phase: 'failed' });
      expect(statMock).not.toHaveBeenCalled();
      expect(removeMock).not.toHaveBeenCalled();
    });

    it('treats a zero-byte file as missing instead of playable', async () => {
      useDownloadStore.setState({
        items: { [seededKey]: downloadedInfo(seededTrack) },
      });
      statMock.mockResolvedValue(fileInfo(0));

      const playable = await useDownloadStore
        .getState()
        .getPlayableDownload(seededTrack);

      expect(playable).toBeUndefined();
      expect(useDownloadStore.getState().items[seededKey]).toBeUndefined();
      expect(
        useDownloadStore.getState().downloadStates[seededKey]?.error,
      ).toMatch(/missing/i);
    });

    it('does not trust or delete a file whose extension disagrees with the index', async () => {
      useDownloadStore.setState({
        items: {
          [seededKey]: downloadedInfo(seededTrack, {
            fileName: `${seededKey}.webm`,
            container: 'm4a',
          }),
        },
      });

      const playable = await useDownloadStore
        .getState()
        .getPlayableDownload(seededTrack);

      expect(playable).toBeUndefined();
      expect(useDownloadStore.getState().items[seededKey]).toBeUndefined();
      expect(removeMock).not.toHaveBeenCalled();
    });

    it('offers a retry that clears the failure and re-downloads', async () => {
      await seedItem();
      statMock.mockRejectedValue(new Error('ENOENT'));
      await useDownloadStore.getState().reconcileDownloads();

      const original = useDownloadStore.getState().downloadTrack;
      let retried = 0;
      useDownloadStore.setState({
        downloadTrack: async () => {
          retried += 1;
          return true;
        },
      });

      try {
        const ok = await useDownloadStore
          .getState()
          .retryDownloadByKey(seededKey);
        expect(ok).toBe(true);
        expect(retried).toBe(1);
        expect(
          useDownloadStore.getState().downloadStates[seededKey],
        ).toBeUndefined();
      } finally {
        useDownloadStore.setState({ downloadTrack: original });
      }
    });
  });
});
