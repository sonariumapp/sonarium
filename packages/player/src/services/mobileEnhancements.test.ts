import { readTextFile } from '@tauri-apps/plugin-fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getTrackDownloadKey, useDownloadStore } from '../stores/downloadStore';
import { useQueueStore } from '../stores/queue/queueStore';
import { createQueueItem } from '../test/fixtures/queue';
import {
  fetchLyricsForTrack,
  lyricsForQueueItem,
  mergePersistedMobileEnhancements,
  useMobileEnhancementsStore,
} from './mobileEnhancements';
import { fetchMobileLyrics, type MobileLyricsResult } from './mobileLyrics';

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppData: 'AppData' },
  readTextFile: vi.fn(),
  writeTextFile: vi.fn(),
  readFile: vi.fn(),
  remove: vi.fn(),
  stat: vi.fn(),
}));

vi.mock('./mobileLyrics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mobileLyrics')>()),
  fetchMobileLyrics: vi.fn(),
}));

const fetchLyricsMock = vi.mocked(fetchMobileLyrics);
const readTextFileMock = vi.mocked(readTextFile);

const syncedResult = (text: string, timeSec: number): MobileLyricsResult => ({
  source: 'LRCLIB',
  synced: true,
  instrumental: false,
  lines: [{ timeSec, text }],
  plainText: text,
  raw: '',
});

describe('fetchLyricsForTrack', () => {
  afterEach(() => {
    useQueueStore.setState({ items: [], currentIndex: 0 });
    useMobileEnhancementsStore.setState({
      lyricsTrackItemId: null,
      syncedLyrics: [],
      plainLyrics: null,
      lyricsLoading: false,
    });
    vi.clearAllMocks();
  });

  it('ignores a stale lookup once a newer track takes over', async () => {
    const itemA = createQueueItem('Song A');
    const itemB = createQueueItem('Song B');
    useQueueStore.setState({ items: [itemA, itemB], currentIndex: 0 });

    let releaseA: (value: MobileLyricsResult | null) => void = () => {};
    const lookupA = new Promise<MobileLyricsResult | null>((resolve) => {
      releaseA = resolve;
    });
    fetchLyricsMock.mockImplementationOnce(() => lookupA);
    fetchLyricsMock.mockImplementationOnce(async () =>
      syncedResult('Line B', 3),
    );

    const pendingA = fetchLyricsForTrack(itemA.id, itemA.track);

    // The queue moves on to B while A's lookup is still in flight.
    useQueueStore.setState({ currentIndex: 1 });
    await fetchLyricsForTrack(itemB.id, itemB.track);

    releaseA(syncedResult('Line A', 1));
    await pendingA;

    const state = useMobileEnhancementsStore.getState();
    expect(state.lyricsTrackItemId).toBe(itemB.id);
    expect(state.syncedLyrics).toEqual([{ timeSec: 3, text: 'Line B' }]);
    expect(state.lyricsLoading).toBe(false);
  });

  it('clears the previous track lyrics before the new lookup resolves', async () => {
    const itemA = createQueueItem('Song A');
    const itemB = createQueueItem('Song B');
    useQueueStore.setState({ items: [itemA, itemB], currentIndex: 1 });
    useMobileEnhancementsStore.setState({
      lyricsTrackItemId: itemA.id,
      syncedLyrics: [{ timeSec: 1, text: 'Old line A' }],
      plainLyrics: 'Old line A',
      lyricsLoading: false,
    });

    fetchLyricsMock.mockImplementationOnce(() => new Promise(() => {}));
    void fetchLyricsForTrack(itemB.id, itemB.track);

    const state = useMobileEnhancementsStore.getState();
    expect(state.lyricsTrackItemId).toBe(itemB.id);
    expect(state.syncedLyrics).toEqual([]);
    expect(state.plainLyrics).toBeNull();
    expect(state.lyricsLoading).toBe(true);
  });

  it('ignores a late lookup call for an item that is no longer current', async () => {
    const itemA = createQueueItem('Song A');
    const itemB = createQueueItem('Song B');
    useQueueStore.setState({ items: [itemA, itemB], currentIndex: 1 });
    useMobileEnhancementsStore.setState({
      lyricsTrackItemId: itemB.id,
      syncedLyrics: [{ timeSec: 3, text: 'Line B' }],
      plainLyrics: 'Line B',
      lyricsLoading: false,
    });

    await fetchLyricsForTrack(itemA.id, itemA.track);

    expect(fetchLyricsMock).not.toHaveBeenCalled();
    const state = useMobileEnhancementsStore.getState();
    expect(state.lyricsTrackItemId).toBe(itemB.id);
    expect(state.syncedLyrics).toEqual([{ timeSec: 3, text: 'Line B' }]);
    expect(state.lyricsLoading).toBe(false);
  });

  it('hides stored lines whose item id is not the current track', () => {
    const stale = lyricsForQueueItem(
      {
        lyricsTrackItemId: 'item-a',
        syncedLyrics: [{ timeSec: 1, text: 'Old line A' }],
        plainLyrics: 'Old line A',
        lyricsLoading: false,
      },
      'item-b',
    );
    expect(stale.matches).toBe(false);
    expect(stale.syncedLyrics).toEqual([]);
    expect(stale.plainLyrics).toBeNull();
    expect(stale.loading).toBe(true);

    const current = lyricsForQueueItem(
      {
        lyricsTrackItemId: 'item-b',
        syncedLyrics: [{ timeSec: 3, text: 'Line B' }],
        plainLyrics: 'Line B',
        lyricsLoading: false,
      },
      'item-b',
    );
    expect(current.matches).toBe(true);
    expect(current.syncedLyrics).toEqual([{ timeSec: 3, text: 'Line B' }]);
    expect(current.plainLyrics).toBe('Line B');
    expect(current.loading).toBe(false);
  });

  it('uses lyrics saved with an offline download before asking providers', async () => {
    const item = createQueueItem('Downloaded Song');
    useQueueStore.setState({ items: [item], currentIndex: 0 });
    const key = getTrackDownloadKey(item.track);
    useDownloadStore.setState({
      items: {
        [key]: {
          key,
          fileName: `${key}.m4a`,
          title: item.track.title,
          artist: item.track.artists?.[0]?.name ?? 'Unknown',
          lyricsFileName: `${key}.lyrics.json`,
          downloadedAtIso: new Date().toISOString(),
        },
      },
    });
    readTextFileMock.mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        source: 'LRCLIB',
        synced: true,
        instrumental: false,
        lines: [{ timeSec: 5, text: 'Stored line' }],
        plainText: 'Stored line',
        raw: '[00:05.00] Stored line',
      }),
    );

    await fetchLyricsForTrack(item.id, item.track);

    expect(fetchLyricsMock).not.toHaveBeenCalled();
    expect(useMobileEnhancementsStore.getState().syncedLyrics).toEqual([
      { timeSec: 5, text: 'Stored line' },
    ]);
  });

  it('clears the loading state when every provider fails', async () => {
    const item = createQueueItem('Song A');
    useQueueStore.setState({ items: [item], currentIndex: 0 });

    fetchLyricsMock.mockRejectedValueOnce(
      new DOMException('Aborted', 'AbortError'),
    );

    await fetchLyricsForTrack(item.id, item.track);

    const state = useMobileEnhancementsStore.getState();
    expect(state.lyricsTrackItemId).toBe(item.id);
    expect(state.syncedLyrics).toEqual([]);
    expect(state.plainLyrics).toBeNull();
    expect(state.lyricsLoading).toBe(false);
  });

  it('mergePersistedMobileEnhancements sanitizes malformed persisted state', () => {
    useMobileEnhancementsStore.setState({
      playbackSpeed: 1,
      preservePitch: true,
      bassBoostDb: 0,
      loudnessBoostDb: 0,
      eqBands: [0, 0, 0, 0, 0],
      oledBlackMode: false,
      shakeSensitivity: 'medium',
      crossfadeSeconds: 0,
    });
    const current = useMobileEnhancementsStore.getState();
    const merged = mergePersistedMobileEnhancements(
      {
        playbackSpeed: 'fast',
        preservePitch: false,
        bassBoostDb: 999,
        loudnessBoostDb: -5,
        eqBands: ['bad', 3, null],
        oledBlackMode: 'yes',
        shakeSensitivity: 'wild',
        crossfadeSeconds: -10,
      },
      current,
    );

    expect(merged.playbackSpeed).toBe(1);
    expect(merged.preservePitch).toBe(false);
    expect(merged.bassBoostDb).toBe(12);
    expect(merged.loudnessBoostDb).toBe(0);
    expect(merged.eqBands).toEqual([0, 3, 0, 0, 0]);
    expect(merged.oledBlackMode).toBe(false);
    expect(merged.shakeSensitivity).toBe('medium');
    expect(merged.crossfadeSeconds).toBe(0);
    expect(merged.setPlaybackSpeed).toBe(current.setPlaybackSpeed);
    expect(mergePersistedMobileEnhancements('broken', current)).toBe(current);
  });
});
