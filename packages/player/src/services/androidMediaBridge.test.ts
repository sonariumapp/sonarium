import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Playlist, QueueItem, Track } from '@nuclearplayer/model';

import {
  useDownloadStore,
  type DownloadedTrackInfo,
} from '../stores/downloadStore';
import { useFavoritesStore } from '../stores/favoritesStore';
import { usePlaylistStore } from '../stores/playlistStore';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import {
  albumArtistFor,
  buildAutoLibrarySnapshot,
  clearAndroidMediaLyricsCache,
  downloadAutoItemId,
  favoriteAutoItemId,
  handleAndroidAutoPlayEvent,
  initAndroidAutoLibrary,
  initAndroidMediaBridge,
  installAndroidAutoPlayFallback,
  mediaSessionDurationMs,
  mediaSessionHasNext,
  mediaSessionHasPrevious,
  resetAndroidAutoBridgeForTests,
  resetAndroidMediaBridgeForTests,
  resolveAndroidAutoPlayTarget,
} from './androidMediaBridge';
import { lyricsHost } from './lyricsHost';
import { playbackManager } from './playback';

const queue = (
  itemIds: string[],
  currentIndex: number,
  playOrder: string[] = itemIds,
  playCursor = currentIndex,
) => ({
  items: itemIds.map((id) => ({ id })),
  currentIndex,
  playOrder,
  playCursor,
});

describe('mediaSessionHasNext', () => {
  it('uses the visible index when shuffle is disabled', () => {
    expect(
      mediaSessionHasNext(queue(['a', 'b', 'c'], 1), 'b', 'off', false),
    ).toBe(true);
    expect(
      mediaSessionHasNext(queue(['a', 'b', 'c'], 2), 'c', 'off', false),
    ).toBe(false);
  });

  it('uses the shuffle cursor order instead of the visible list end', () => {
    const shuffled = queue(['a', 'b', 'c'], 2, ['c', 'a', 'b'], 0);
    expect(mediaSessionHasNext(shuffled, 'c', 'off', true)).toBe(true);

    const atShuffleEnd = queue(['a', 'b', 'c'], 0, ['b', 'c', 'a'], 2);
    expect(mediaSessionHasNext(atShuffleEnd, 'a', 'off', true)).toBe(false);
  });

  it('reports next for repeat-all and not for repeat-one at the end', () => {
    expect(mediaSessionHasNext(queue(['a'], 0), 'a', 'all', false)).toBe(true);
    expect(mediaSessionHasNext(queue(['a'], 0), 'a', 'one', false)).toBe(false);
  });

  it('falls back to the visible index when the shuffle order is unusable', () => {
    const invalid = queue(['a', 'b'], 0, ['a'], 0);
    expect(mediaSessionHasNext(invalid, 'a', 'off', true)).toBe(true);
  });
});

describe('albumArtistFor', () => {
  const track = (overrides: Partial<Track> = {}): Track => ({
    title: 'Song',
    artists: [
      {
        name: 'Track Artist',
        roles: [],
        source: { provider: 'test', id: '1' },
      },
    ],
    source: { provider: 'test', id: 't' },
    ...overrides,
  });

  it('prefers album artists and joins multiple names', () => {
    expect(
      albumArtistFor(
        track({
          album: {
            title: 'Album',
            artists: [
              { name: 'Album One', source: { provider: 'test', id: 'a1' } },
              { name: 'Album Two', source: { provider: 'test', id: 'a2' } },
            ],
            source: { provider: 'test', id: 'al' },
          },
        }),
      ),
    ).toBe('Album One, Album Two');
  });

  it('falls back to track artists when the album has none', () => {
    expect(albumArtistFor(track())).toBe('Track Artist');
  });
});

describe('mediaSessionDurationMs', () => {
  it('uses the live duration first and the track duration as fallback', () => {
    expect(mediaSessionDurationMs(123.4, 99900)).toBe(123400);
    expect(mediaSessionDurationMs(0, 123400)).toBe(123400);
    expect(mediaSessionDurationMs(Number.NaN, undefined)).toBe(0);
  });
});

describe('mediaSessionHasPrevious', () => {
  it('uses the visible index when shuffle is disabled', () => {
    expect(
      mediaSessionHasPrevious(queue(['a', 'b', 'c'], 1), 'b', 'off', false),
    ).toBe(true);
    expect(
      mediaSessionHasPrevious(queue(['a', 'b', 'c'], 0), 'a', 'off', false),
    ).toBe(false);
  });

  it('uses the shuffle cursor order instead of the visible list start', () => {
    const shuffled = queue(['a', 'b', 'c'], 2, ['c', 'a', 'b'], 0);
    expect(mediaSessionHasPrevious(shuffled, 'c', 'off', true)).toBe(false);

    const later = queue(['a', 'b', 'c'], 0, ['b', 'c', 'a'], 2);
    expect(mediaSessionHasPrevious(later, 'a', 'off', true)).toBe(true);
  });

  it('reports previous for repeat-all and not for repeat-one at the start', () => {
    expect(mediaSessionHasPrevious(queue(['a'], 0), 'a', 'all', false)).toBe(
      true,
    );
    expect(mediaSessionHasPrevious(queue(['a'], 0), 'a', 'one', false)).toBe(
      false,
    );
  });

  it('falls back to the visible index when the shuffle order is unusable', () => {
    const invalid = queue(['a', 'b'], 1, ['a'], 0);
    expect(mediaSessionHasPrevious(invalid, 'b', 'off', true)).toBe(true);
  });
});

const makeTrack = (id: string, title = `Track ${id}`): Track => ({
  title,
  artists: [{ name: 'Artist', roles: [] }],
  source: { provider: 'test', id },
});

const makeQueueItem = (id: string, track = makeTrack(id)): QueueItem => ({
  id,
  track,
  status: 'idle',
  addedAtIso: '2026-01-01T00:00:00.000Z',
});

const makePlaylist = (id: string, tracks: Track[]): Playlist => ({
  id,
  name: `List ${id}`,
  createdAtIso: '2026-01-01T00:00:00.000Z',
  lastModifiedIso: '2026-01-01T00:00:00.000Z',
  isReadOnly: false,
  items: tracks.map((track, index) => ({
    id: `${id}-item-${index}`,
    track,
    addedAtIso: '2026-01-01T00:00:00.000Z',
  })),
});

const makeDownload = (key: string): DownloadedTrackInfo => ({
  key,
  fileName: `${key}.flac`,
  title: `Download ${key}`,
  artist: 'Artist',
  durationMs: 180000,
  container: 'flac',
  streamId: key,
  provider: 'test',
  downloadedAtIso: '2026-01-01T00:00:00.000Z',
});

describe('buildAutoLibrarySnapshot', () => {
  it('builds the native schema with stable ids and queue urls only', () => {
    const first = makeTrack('first');
    const secondQueue = makeQueueItem('queue-2', {
      ...makeTrack('second'),
      streamCandidates: [
        {
          id: 'cand-second',
          title: 'Track second',
          failed: false,
          lastResolvedAtIso: new Date().toISOString(),
          source: { provider: 'test', id: 'cand-second' },
          stream: {
            url: 'http://127.0.0.1:9100/local/second.flac',
            protocol: 'http',
            source: { provider: 'test', id: 'cand-second' },
          },
        },
      ],
    });
    const favorite = makeTrack('favorite');
    const playlistTrack = makeTrack('playlist-track');
    const download = makeDownload('download-key');
    const snapshot = buildAutoLibrarySnapshot({
      queueItems: [makeQueueItem('queue-1', first), secondQueue],
      queueCurrentIndex: 0,
      currentUrl: 'http://127.0.0.1:9100/local/first.flac',
      favorites: [favorite],
      playlists: [makePlaylist('trip', [playlistTrack])],
      downloads: [download],
    });

    expect(snapshot.queue).toHaveLength(2);
    expect(snapshot.queue[0]).toMatchObject({
      id: 'queue-1',
      title: 'Track first',
      artist: 'Artist',
      url: 'http://127.0.0.1:9100/local/first.flac',
    });
    expect(snapshot.queue[1]).toMatchObject({
      id: 'queue-2',
      url: 'http://127.0.0.1:9100/local/second.flac',
    });
    expect(snapshot.favorites[0]?.id).toBe(favoriteAutoItemId(favorite));
    expect(snapshot.favorites[0]?.url).toBeUndefined();
    expect(snapshot.playlists[0]).toMatchObject({
      id: 'trip',
      title: 'List trip',
    });
    expect(snapshot.playlists[0]?.items[0]?.id).toBe('trip-item-0');
    expect(snapshot.library[0]?.id).toBe(downloadAutoItemId(download.key));
    expect(snapshot.library[0]?.title).toBe('Download download-key');
  });

  it('drops invalid current urls and keeps payloads inside native limits', () => {
    const queueItems = Array.from({ length: 320 }, (_, index) =>
      makeQueueItem(`q-${index}`, makeTrack(`q-${index}`, 'x'.repeat(700))),
    );
    const favorites = Array.from({ length: 150 }, (_, index) =>
      makeTrack(`f-${index}`),
    );
    const downloads = Array.from({ length: 150 }, (_, index) =>
      makeDownload(`d-${index}`),
    );
    const playlists = Array.from({ length: 120 }, (_, index) =>
      makePlaylist(`p-${index}`, [makeTrack(`pt-${index}`)]),
    );
    const snapshot = buildAutoLibrarySnapshot({
      queueItems,
      queueCurrentIndex: 300,
      currentUrl: 'javascript:alert(1)',
      favorites,
      playlists,
      downloads,
    });
    const total =
      snapshot.queue.length +
      snapshot.favorites.length +
      snapshot.library.length +
      snapshot.playlists.reduce((sum, entry) => sum + entry.items.length, 0);
    expect(total).toBeLessThanOrEqual(500);
    expect(snapshot.queue).toHaveLength(200);
    expect(snapshot.queue.some((item) => item.id === 'q-300')).toBe(true);
    expect(snapshot.favorites).toHaveLength(100);
    expect(snapshot.library).toHaveLength(100);
    expect(snapshot.playlists.length).toBeLessThanOrEqual(100);
    expect(
      snapshot.queue.every(
        (item) => item.title.length <= 512 && item.url === undefined,
      ),
    ).toBe(true);
  });
});

describe('android auto library push', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetAndroidAutoBridgeForTests();
    useQueueStore.setState({ items: [], currentIndex: 0 });
    useFavoritesStore.setState({ tracks: [] });
    usePlaylistStore.setState({ playlists: new Map(), index: [] });
    useDownloadStore.setState({ items: {} });
    useSoundStore.setState({
      src: null,
      srcItemId: null,
      status: 'stopped',
      seek: 0,
    });
    useSettingsStore.setState({
      values: { 'core.privacy.mediaShield': false },
    });
  });

  afterEach(() => {
    resetAndroidAutoBridgeForTests();
    delete window.SonariumAndroid;
    vi.useRealTimers();
  });

  it('pushes on init and debounces store changes until cleanup', () => {
    const playbackSetLibrary = vi.fn();
    window.SonariumAndroid = {
      playbackSetLibrary,
    } as unknown as Window['SonariumAndroid'];

    const stop = initAndroidAutoLibrary();
    expect(playbackSetLibrary).toHaveBeenCalledTimes(1);
    expect(JSON.parse(playbackSetLibrary.mock.calls[0][0] as string)).toEqual({
      queue: [],
      favorites: [],
      playlists: [],
      library: [],
    });

    useQueueStore.setState({
      items: [makeQueueItem('a')],
      currentIndex: 0,
    });
    useQueueStore.setState({
      items: [makeQueueItem('a'), makeQueueItem('b')],
      currentIndex: 0,
    });
    expect(playbackSetLibrary).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(249);
    expect(playbackSetLibrary).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(playbackSetLibrary).toHaveBeenCalledTimes(2);

    stop();
    useQueueStore.setState({ items: [], currentIndex: 0 });
    vi.advanceTimersByTime(1000);
    expect(playbackSetLibrary).toHaveBeenCalledTimes(2);
  });

  it('does not push the library while the media privacy shield is on', () => {
    const playbackSetLibrary = vi.fn();
    window.SonariumAndroid = {
      playbackSetLibrary,
    } as unknown as Window['SonariumAndroid'];
    useSettingsStore.setState({
      values: { 'core.privacy.mediaShield': true },
    });

    const stop = initAndroidAutoLibrary();
    useQueueStore.setState({ items: [makeQueueItem('a')], currentIndex: 0 });
    vi.advanceTimersByTime(500);
    expect(playbackSetLibrary).not.toHaveBeenCalled();

    useSettingsStore.setState({
      values: { 'core.privacy.mediaShield': false },
    });
    vi.advanceTimersByTime(250);
    expect(playbackSetLibrary).toHaveBeenCalledTimes(1);
    stop();
  });

  it('skips pushes while the bridge is absent', () => {
    window.SonariumAndroid = undefined;
    const stop = initAndroidAutoLibrary();
    useQueueStore.setState({ items: [makeQueueItem('a')], currentIndex: 0 });
    expect(() => vi.advanceTimersByTime(500)).not.toThrow();
    stop();
  });
});

describe('android auto-play events', () => {
  beforeEach(() => {
    resetAndroidAutoBridgeForTests();
    useQueueStore.setState({
      items: [makeQueueItem('a'), makeQueueItem('b')],
      currentIndex: 0,
      playOrder: [],
      playCursor: 0,
      playNextTailId: null,
    });
    useFavoritesStore.setState({ tracks: [] });
    usePlaylistStore.setState({ playlists: new Map(), index: [] });
    useDownloadStore.setState({ items: {} });
    useSoundStore.setState({
      src: null,
      srcItemId: null,
      status: 'stopped',
      seek: 0,
      seekVersion: 0,
      duration: 0,
    });
    useSettingsStore.setState({
      values: { 'core.privacy.mediaShield': false },
    });
    vi.spyOn(playbackManager, 'play').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetAndroidAutoBridgeForTests();
    delete window.SonariumAndroid;
    useQueueStore.setState({ items: [], currentIndex: 0 });
    useFavoritesStore.setState({ tracks: [] });
    usePlaylistStore.setState({ playlists: new Map(), index: [] });
    useDownloadStore.setState({ items: {} });
    useSoundStore.setState({
      src: null,
      srcItemId: null,
      status: 'stopped',
      seek: 0,
      seekVersion: 0,
    });
  });

  it('resolves ids for favorites, playlists, library and all', () => {
    const favorite = makeTrack('fav');
    const playlist = makePlaylist('trip', [makeTrack('p1'), makeTrack('p2')]);
    const download = makeDownload('dl');
    const state = {
      queueItems: [makeQueueItem('a'), makeQueueItem('b')],
      favorites: [favorite],
      playlists: [playlist],
      downloads: [download],
    };
    expect(
      resolveAndroidAutoPlayTarget({ itemId: 'b', context: 'queue' }, state),
    ).toMatchObject({ kind: 'queue', itemId: 'b' });
    expect(
      resolveAndroidAutoPlayTarget(
        { itemId: favoriteAutoItemId(favorite), context: 'favorites' },
        state,
      ),
    ).toMatchObject({ kind: 'list', index: 0 });
    expect(
      resolveAndroidAutoPlayTarget(
        { itemId: 'trip-item-1', context: 'playlist:trip' },
        state,
      ),
    ).toMatchObject({ kind: 'list', index: 1 });
    expect(
      resolveAndroidAutoPlayTarget(
        { itemId: downloadAutoItemId(download.key), context: 'library' },
        state,
      ),
    ).toMatchObject({ kind: 'list', index: 0 });
    expect(
      resolveAndroidAutoPlayTarget(
        { itemId: 'trip-item-1', context: 'all' },
        state,
      ),
    ).toMatchObject({ kind: 'list', index: 4 });
    expect(
      resolveAndroidAutoPlayTarget(
        { itemId: 'missing', context: 'favorites' },
        state,
      ),
    ).toBeNull();
  });

  it('jumps within the existing queue and seeks without replacing it', () => {
    useSoundStore.setState({
      src: { url: 'file:///music/b.flac', protocol: 'file' },
      srcItemId: 'b',
      status: 'playing',
    });
    const handled = handleAndroidAutoPlayEvent({
      type: 'auto-play',
      itemId: 'b',
      context: 'queue',
      positionMs: 5000,
    });
    expect(handled).toBe(true);
    expect(useQueueStore.getState().currentIndex).toBe(1);
    expect(useQueueStore.getState().items.map((item) => item.id)).toEqual([
      'a',
      'b',
    ]);
    expect(useSoundStore.getState().seek).toBe(5);
    expect(playbackManager.play).toHaveBeenCalledTimes(1);
  });

  it('replaces the queue from a playlist context and starts at the selected track', () => {
    const playlist = makePlaylist('trip', [
      makeTrack('p1'),
      makeTrack('p2'),
      makeTrack('p3'),
    ]);
    usePlaylistStore.setState({ playlists: new Map([['trip', playlist]]) });
    const handled = handleAndroidAutoPlayEvent({
      type: 'auto-play',
      itemId: 'trip-item-1',
      context: 'playlist:trip',
      playlistId: 'trip',
      positionMs: 2500,
    });
    expect(handled).toBe(true);
    expect(
      useQueueStore.getState().items.map((item) => item.track.title),
    ).toEqual(['Track p1', 'Track p2', 'Track p3']);
    expect(useQueueStore.getState().currentIndex).toBe(1);
    expect(useSoundStore.getState().seek).toBe(2.5);
    expect(playbackManager.play).toHaveBeenCalledTimes(1);
  });

  it('ignores missing or stale items without touching playback', () => {
    const before = useQueueStore.getState().items;
    expect(
      handleAndroidAutoPlayEvent({
        type: 'auto-play',
        itemId: 'gone',
        context: 'queue',
      }),
    ).toBe(false);
    expect(useQueueStore.getState().items).toBe(before);
    expect(useQueueStore.getState().currentIndex).toBe(0);
    expect(playbackManager.play).not.toHaveBeenCalled();
  });

  it('handles auto-play through the fallback event listener when no sound is mounted', () => {
    useFavoritesStore.setState({
      tracks: [
        { ref: makeTrack('fav'), addedAtIso: '2026-01-01T00:00:00.000Z' },
      ],
    });
    installAndroidAutoPlayFallback();
    window.__NUCLEAR_NATIVE_PLAYBACK__?.({
      type: 'auto-play',
      itemId: favoriteAutoItemId(makeTrack('fav')),
      context: 'favorites',
      positionMs: 0,
    });
    expect(useQueueStore.getState().items[0]?.track.title).toBe('Track fav');
    expect(playbackManager.play).toHaveBeenCalledTimes(1);
  });
});

const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
};

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const attributedPlain = (text: string) => [
  {
    providerId: 'test',
    providerName: 'Test',
    lyrics: {
      type: 'plain' as const,
      metadata: {},
      sections: [{ lines: [{ segments: [{ text }] }] }],
    },
  },
];

describe('android media session lyrics', () => {
  let updateMediaSessionWithAlbumArtist: ReturnType<typeof vi.fn>;
  let updateMediaSessionLyrics: ReturnType<typeof vi.fn>;
  let getLyrics: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    resetAndroidMediaBridgeForTests();
    resetAndroidAutoBridgeForTests();
    clearAndroidMediaLyricsCache();
    useQueueStore.setState({
      items: [],
      currentIndex: 0,
      playOrder: [],
      playCursor: 0,
      playNextTailId: null,
    });
    useSoundStore.setState({
      src: null,
      srcItemId: null,
      status: 'stopped',
      seek: 0,
      seekVersion: 0,
      duration: 0,
    });
    useSettingsStore.setState({
      values: { 'core.privacy.mediaShield': false },
    });
    updateMediaSessionWithAlbumArtist = vi.fn();
    updateMediaSessionLyrics = vi.fn();
    window.SonariumAndroid = {
      updateMediaSession: vi.fn(),
      updateMediaSessionWithAlbumArtist,
      updateMediaSessionLyrics,
    } as unknown as Window['SonariumAndroid'];
    getLyrics = vi
      .spyOn(lyricsHost, 'getLyricsForTrack')
      .mockResolvedValue(attributedPlain('Default line'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetAndroidMediaBridgeForTests();
    resetAndroidAutoBridgeForTests();
    clearAndroidMediaLyricsCache();
    delete window.SonariumAndroid;
    useQueueStore.setState({ items: [], currentIndex: 0 });
    useSoundStore.setState({
      src: null,
      srcItemId: null,
      status: 'stopped',
      seek: 0,
      seekVersion: 0,
    });
  });

  it('clears the previous lyrics extras when a new track starts', async () => {
    const itemA = makeQueueItem('a');
    const itemB = makeQueueItem('b');
    useQueueStore.setState({ items: [itemA], currentIndex: 0 });
    useSoundStore.setState({ srcItemId: 'a', status: 'playing' });
    getLyrics.mockResolvedValueOnce(attributedPlain('Line A'));

    initAndroidMediaBridge();
    await flushMicrotasks();
    expect(updateMediaSessionLyrics).toHaveBeenCalledWith(
      '',
      'Line A',
      expect.any(Number),
    );

    useQueueStore.setState({ items: [itemA, itemB], currentIndex: 1 });
    useSoundStore.setState({ srcItemId: 'b' });

    const latestCall = updateMediaSessionWithAlbumArtist.mock.calls.at(
      -1,
    ) as unknown[];
    expect(latestCall?.[0]).toBe('Track b');
    expect(latestCall?.[10]).toBe('');
    expect(latestCall?.[11]).toBe('');
  });

  it('ignores a late old-track lookup after the new track started', async () => {
    const itemA = makeQueueItem('a');
    const itemB = makeQueueItem('b');
    const lookupA = deferred<ReturnType<typeof attributedPlain>>();
    const lookupB = deferred<ReturnType<typeof attributedPlain>>();
    getLyrics
      .mockImplementationOnce(() => lookupA.promise)
      .mockImplementationOnce(() => lookupB.promise);

    useQueueStore.setState({ items: [itemA], currentIndex: 0 });
    useSoundStore.setState({ srcItemId: 'a', status: 'playing' });
    initAndroidMediaBridge();

    useQueueStore.setState({ items: [itemA, itemB], currentIndex: 1 });
    useSoundStore.setState({ srcItemId: 'b' });

    lookupB.resolve(attributedPlain('Line B'));
    await flushMicrotasks();
    expect(updateMediaSessionLyrics).toHaveBeenCalledWith(
      '',
      'Line B',
      expect.any(Number),
    );
    const callsAfterB = updateMediaSessionLyrics.mock.calls.length;

    lookupA.resolve(attributedPlain('Line A'));
    await flushMicrotasks();

    expect(updateMediaSessionLyrics.mock.calls.length).toBe(callsAfterB);
    expect(
      updateMediaSessionLyrics.mock.calls.some((call) => call[1] === 'Line A'),
    ).toBe(false);
  });
});
