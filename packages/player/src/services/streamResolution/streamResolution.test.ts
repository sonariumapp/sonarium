import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StreamCandidate } from '@nuclearplayer/model';

import { useDownloadStore } from '../../stores/downloadStore';
import { useQueueStore } from '../../stores/queue/queueStore';
import { setSetting, useSettingsStore } from '../../stores/settingsStore';
import { useSoundStore } from '../../stores/soundStore';
import { createQueueItem } from '../../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../../test/utils/inMemoryTauriStore';
import { monochromeHost } from '../monochromeHost';
import {
  clearMonochromeProviderCaches,
  registerBuiltInMonochromeProvider,
} from '../monochromeProvider';
import { playbackManager } from '../playback';
import { STRICT_OFFLINE_SETTING_ID } from '../privacyGuard';
import { providersHost } from '../providersHost';
import { clearStreamingHostCaches, streamingHost } from '../streamingHost';
import { resetStreamServerInfoForTests } from '../streamServer';
import { clearAllOfflineBypass } from './offlineBypass';
import { streamResolution } from './streamResolution';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn().mockResolvedValue(9100),
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppData: '/home/user/.local/share/com.nuclearplayer' },
  readDir: vi.fn().mockResolvedValue([]),
  readFile: vi.fn(),
  remove: vi.fn(),
  stat: vi.fn().mockResolvedValue({ size: 1024 }),
  writeTextFile: vi.fn(),
}));

const candidate = (
  id: string,
  provider: string,
  title: string,
): StreamCandidate => ({
  id,
  title,
  failed: false,
  source: { provider, id },
});

const putSingleItem = (item = createQueueItem('Current Song')) => {
  useQueueStore.setState({
    items: [item],
    currentIndex: 0,
    isReady: true,
    isLoading: false,
  });
  return item;
};

describe('StreamResolution', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
    providersHost.clear();
    clearStreamingHostCaches();
    clearMonochromeProviderCaches();
    resetStreamServerInfoForTests();
    clearAllOfflineBypass();
    useDownloadStore.setState({ items: {}, downloadingKeys: {} });
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
    useQueueStore.setState({
      items: [],
      currentIndex: 0,
      playOrder: [],
      playCursor: 0,
      playNextTailId: null,
      isReady: true,
      isLoading: false,
    });
    useSoundStore.setState({
      src: null,
      status: 'stopped',
      seek: 0,
      seekVersion: 0,
      seekTarget: undefined,
      seekTargetUrl: null,
      duration: 0,
    });
  });

  afterEach(async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, false);
    vi.restoreAllMocks();
  });

  it('does not call any provider while strict offline is on', async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, true);
    const item = putSingleItem(createQueueItem('Offline Provider Song'));
    const searchForTrack = vi.fn(async (_artist, title: string) => [
      candidate('c1', 'youtube', title),
    ]);
    const getStreamUrl = vi.fn();
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack,
      getStreamUrl,
    });

    await streamResolution.resolve(item, { autoPlay: true });

    expect(searchForTrack).not.toHaveBeenCalled();
    expect(getStreamUrl).not.toHaveBeenCalled();
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('error');
    expect(current?.error).toBe('streaming:errors.noCandidatesFound');
    expect(useSoundStore.getState().src).toBeNull();
  });

  it('does not start playback when the item is removed while its candidates load', async () => {
    const item = putSingleItem(createQueueItem('Removed Song'));
    let resolveSearch: ((candidates: StreamCandidate[]) => void) | undefined;
    const searchForTrack = vi.fn(
      () =>
        new Promise<StreamCandidate[]>((resolve) => {
          resolveSearch = resolve;
        }),
    );
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack,
      getStreamUrl: vi.fn(),
    });
    const startTrackSpy = vi.spyOn(playbackManager, 'startTrack');

    const pending = streamResolution.resolve(item, { autoPlay: true });
    await vi.waitFor(() => expect(searchForTrack).toHaveBeenCalledTimes(1));
    useQueueStore.getState().clearQueue();
    resolveSearch?.([candidate('c1', 'youtube', 'Removed Song')]);
    await pending;

    expect(startTrackSpy).not.toHaveBeenCalled();
    expect(useSoundStore.getState().src).toBeNull();
    expect(useQueueStore.getState().getCurrentItem()).toBeUndefined();
  });

  it('stops the previous source when the next item fails to resolve', async () => {
    const first = createQueueItem('Song A');
    const second = createQueueItem('Song B');
    useQueueStore.setState({
      items: [first, second],
      currentIndex: 1,
      isReady: true,
      isLoading: false,
    });
    useSoundStore.setState({
      src: {
        url: 'http://127.0.0.1:9100/stream/previous',
        protocol: 'http',
      },
      srcItemId: first.id,
      status: 'playing',
      seek: 42,
      duration: 180,
    });
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: async () => [],
      getStreamUrl: vi.fn(),
    });

    await streamResolution.resolve(second, { autoPlay: true });

    expect(useQueueStore.getState().getItemById(second.id)?.status).toBe(
      'error',
    );
    expect(useSoundStore.getState().src).toBeNull();
    expect(useSoundStore.getState().status).toBe('stopped');
  });

  it('leaves a superseded item untouched when the abandoned fallback finishes', async () => {
    const first = createQueueItem('Song A');
    const second = createQueueItem('Song B');
    useQueueStore.setState({
      items: [first, second],
      currentIndex: 0,
      isReady: true,
      isLoading: false,
    });
    const streamC1 = {
      url: 'https://cdn.example/b.mp3',
      protocol: 'https' as const,
      source: { provider: 'youtube', id: 'b-1' },
    };
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: async (_artist, title) => {
        if (title === 'Song A') {
          return [];
        }
        return [candidate('b-1', 'youtube', title)];
      },
      getStreamUrl: vi.fn().mockResolvedValue(streamC1),
    });
    let resolveOther: ((candidates: StreamCandidate[]) => void) | undefined;
    const otherSearch = vi.fn(
      () =>
        new Promise<StreamCandidate[]>((resolve) => {
          resolveOther = resolve;
        }),
    );
    providersHost.register({
      id: 'other-provider',
      kind: 'streaming',
      name: 'Other',
      searchForTrack: otherSearch,
      getStreamUrl: vi.fn(),
    });

    const firstResolve = streamResolution.resolve(first, { autoPlay: true });
    await vi.waitFor(() => expect(otherSearch).toHaveBeenCalledTimes(1));
    const secondResolve = streamResolution.resolve(second, {
      autoPlay: true,
    });
    await vi.waitFor(() =>
      expect(useQueueStore.getState().getItemById(second.id)?.status).toBe(
        'success',
      ),
    );
    resolveOther?.([]);
    await Promise.all([firstResolve, secondResolve]);

    const abandoned = useQueueStore.getState().getItemById(first.id);
    expect(abandoned?.status).toBeUndefined();
    expect(abandoned?.error).toBeUndefined();
  });

  it('drops a cached candidate that fails to mount and resolves a fresh stream', async () => {
    const item = putSingleItem(createQueueItem('Broken Cached Song'));
    useQueueStore.getState().updateItemState(item.id, {
      track: {
        ...item.track,
        streamCandidates: [
          {
            ...candidate('cached-broken', 'youtube', 'Broken Cached Song'),
            lastResolvedAtIso: new Date().toISOString(),
            stream: {
              url: 'http://127.0.0.1:9100/stream/broken-cached',
              protocol: 'http',
              source: { provider: 'youtube', id: 'cached-broken' },
            },
          },
        ],
      },
    });
    const queued = useQueueStore.getState().getItemById(item.id)!;
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: async () => [
        candidate('fresh-candidate', 'youtube', 'Broken Cached Song'),
      ],
      getStreamUrl: vi.fn(async () => ({
        url: 'https://cdn.example/fresh-candidate.mp3',
        protocol: 'https' as const,
        source: { provider: 'youtube', id: 'fresh-candidate' },
      })),
    });
    vi.mocked(invoke).mockRejectedValueOnce(new Error('stream server down'));

    await streamResolution.resolve(queued, { autoPlay: true });

    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('success');
    expect(current?.track.streamCandidates?.map((c) => c.id)).toEqual([
      'fresh-candidate',
    ]);
    expect(useSoundStore.getState().src?.url).toContain('/stream/');
  });

  it('tries remaining candidates when one candidate cannot resolve a provider', async () => {
    const item = putSingleItem(createQueueItem('Missing Provider Song'));
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: async () => [
        candidate('missing-provider', 'removed-provider', 'Missing'),
        candidate('working', 'youtube', 'Missing Provider Song'),
      ],
      getStreamUrl: vi.fn(),
    });
    const resolveSpy = vi
      .spyOn(streamingHost, 'resolveStreamForCandidate')
      .mockImplementation(async (current) => {
        if (current.id === 'missing-provider') {
          return undefined;
        }
        return {
          ...current,
          failed: false,
          lastResolvedAtIso: new Date().toISOString(),
          stream: {
            url: 'https://cdn.example/working.mp3',
            protocol: 'https',
            source: { provider: 'youtube', id: 'working' },
          },
        };
      });

    await streamResolution.resolve(item, { autoPlay: true });

    expect(resolveSpy).toHaveBeenCalledTimes(2);
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('success');
    expect(current?.track.streamCandidates?.map((c) => c.id)).toEqual([
      'working',
    ]);
    expect(useSoundStore.getState().src?.url).toContain('/stream/');
  });

  it('waits for an active Monochrome search instead of falling back to YouTube', async () => {
    vi.useFakeTimers();
    try {
      const item = putSingleItem(createQueueItem('Slow Search Song'));
      useSoundStore.setState({ seek: 42 });
      let resolveSearch: ((candidates: StreamCandidate[]) => void) | undefined;
      const slowSearch = vi.fn(
        () =>
          new Promise<StreamCandidate[]>((resolve) => {
            resolveSearch = resolve;
          }),
      );
      providersHost.register({
        id: 'sonarium-monochrome',
        kind: 'streaming',
        name: 'Monochrome',
        searchForTrack: slowSearch,
        getStreamUrl: vi.fn(async (candidateId: string) => ({
          url: `https://cdn.example/${candidateId}.flac`,
          protocol: 'https' as const,
          source: { provider: 'sonarium-monochrome', id: candidateId },
        })),
      });
      providersHost.setActive('streaming', 'sonarium-monochrome');
      const fallbackSearch = vi.fn(async (_artist, title: string) => [
        candidate('fallback-1', 'youtube', title),
      ]);
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: fallbackSearch,
        getStreamUrl: vi.fn(),
      });

      const pending = streamResolution.resolve(item, {
        autoPlay: true,
        startPositionSeconds: 42,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(slowSearch).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(60_000);
      expect(fallbackSearch).not.toHaveBeenCalled();
      expect(useQueueStore.getState().getItemById(item.id)?.status).toBe(
        'loading',
      );

      resolveSearch?.([
        candidate('mono-1', 'sonarium-monochrome', 'Slow Search Song'),
      ]);
      await vi.advanceTimersByTimeAsync(0);
      await pending;

      expect(fallbackSearch).not.toHaveBeenCalled();
      expect(useQueueStore.getState().getItemById(item.id)?.status).toBe(
        'success',
      );
      expect(
        useQueueStore.getState().getItemById(item.id)?.track
          .streamCandidates?.[0]?.source?.provider,
      ).toBe('sonarium-monochrome');
      expect(useSoundStore.getState().src?.startPositionSeconds).toBe(42);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails on an active Monochrome search timeout without falling back to YouTube', async () => {
    const item = putSingleItem(createQueueItem('Timed Out Search Song'));
    registerBuiltInMonochromeProvider();
    providersHost.setActive('streaming', 'sonarium-monochrome');
    vi.spyOn(monochromeHost, 'search').mockRejectedValue(
      new Error('Monochrome search timed out'),
    );
    const youtubeSearch = vi.fn(async (_artist: string, title: string) => [
      candidate('youtube-1', 'youtube', title),
    ]);
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: youtubeSearch,
      getStreamUrl: vi.fn(),
    });

    await streamResolution.resolve(item, { autoPlay: true });

    expect(youtubeSearch).not.toHaveBeenCalled();
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('error');
    expect(current?.error).toBe('streaming:errors.noCandidatesFound');
    expect(useSoundStore.getState().src).toBeNull();
  });

  it('does not fall back to YouTube when active Monochrome returns no candidates', async () => {
    const item = putSingleItem(createQueueItem('No Match Song'));
    registerBuiltInMonochromeProvider();
    providersHost.setActive('streaming', 'sonarium-monochrome');
    vi.spyOn(monochromeHost, 'search').mockResolvedValue([]);
    const youtubeSearch = vi.fn(async (_artist: string, title: string) => [
      candidate('youtube-1', 'youtube', title),
    ]);
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: youtubeSearch,
      getStreamUrl: vi.fn(async (candidateId: string) => ({
        url: `https://cdn.example/${candidateId}.mp3`,
        protocol: 'https' as const,
        source: { provider: 'youtube', id: candidateId },
      })),
    });

    await streamResolution.resolve(item, { autoPlay: true });

    expect(youtubeSearch).not.toHaveBeenCalled();
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('error');
    expect(current?.error).toBe('streaming:errors.noCandidatesFound');
  });

  it('does not fall back to YouTube when Monochrome returns only wrong tracks', async () => {
    const item = putSingleItem(createQueueItem('On the Hook'));
    registerBuiltInMonochromeProvider();
    providersHost.setActive('streaming', 'sonarium-monochrome');
    vi.spyOn(monochromeHost, 'search').mockResolvedValue([
      {
        id: '11111111111111111',
        title: 'Redneck',
        duration: null,
        thumbnail: null,
        channel: 'Lamb of God',
      },
    ]);
    const youtubeSearch = vi.fn(async (_artist: string, title: string) => [
      candidate('youtube-1', 'youtube', title),
    ]);
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: youtubeSearch,
      getStreamUrl: vi.fn(),
    });

    await streamResolution.resolve(item, { autoPlay: true });

    expect(youtubeSearch).not.toHaveBeenCalled();
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('error');
    expect(current?.error).toBe('streaming:errors.allCandidatesFailed');
  });

  it('does not fall back to YouTube when a Monochrome stream lookup times out', async () => {
    vi.useFakeTimers();
    try {
      const item = putSingleItem(createQueueItem('Timeout Song'));
      registerBuiltInMonochromeProvider();
      providersHost.setActive('streaming', 'sonarium-monochrome');
      vi.spyOn(monochromeHost, 'search').mockResolvedValue([
        {
          id: '11111111111111111',
          title: 'Timeout Song',
          duration: null,
          thumbnail: null,
          channel: 'Test Artist',
        },
      ]);
      vi.spyOn(monochromeHost, 'getStream').mockRejectedValue(
        new Error('Monochrome stream timed out'),
      );
      const youtubeSearch = vi.fn(async (_artist: string, title: string) => [
        candidate('youtube-1', 'youtube', title),
      ]);
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: youtubeSearch,
        getStreamUrl: vi.fn(),
      });

      const pending = streamResolution.resolve(item, { autoPlay: true });
      await vi.advanceTimersByTimeAsync(20_000);
      await pending;

      expect(youtubeSearch).not.toHaveBeenCalled();
      const current = useQueueStore.getState().getItemById(item.id);
      expect(current?.status).toBe('error');
      expect(current?.error).toBe('streaming:errors.allCandidatesFailed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a Monochrome playback check failure on Monochrome instead of falling back to YouTube', async () => {
    const item = putSingleItem(createQueueItem('Challenge Song'));
    registerBuiltInMonochromeProvider();
    providersHost.setActive('streaming', 'sonarium-monochrome');
    const search = vi.spyOn(monochromeHost, 'search').mockResolvedValue([
      {
        id: '11111111111111111',
        title: 'Challenge Song',
        duration: null,
        thumbnail: null,
        channel: 'Test Artist',
      },
      {
        id: '22222222222222222',
        title: 'Challenge Song',
        duration: null,
        thumbnail: null,
        channel: 'Test Artist',
      },
    ]);
    const getStream = vi
      .spyOn(monochromeHost, 'getStream')
      .mockRejectedValue(new Error('Monochrome playback check was cancelled'));
    const youtubeSearch = vi.fn(async (_artist: string, title: string) => [
      candidate('youtube-1', 'youtube', title),
    ]);
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: youtubeSearch,
      getStreamUrl: vi.fn(),
    });

    await streamResolution.resolve(item, { autoPlay: true });

    expect(search).toHaveBeenCalledTimes(1);
    // One challenge failure must stop candidate iteration so a second
    // candidate does not reopen another dialog.
    expect(getStream).toHaveBeenCalledTimes(1);
    expect(youtubeSearch).not.toHaveBeenCalled();
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('error');
    expect(current?.error).toBe('streaming:errors.allCandidatesFailed');
    expect(useSoundStore.getState().src).toBeNull();
  });

  it('surfaces a recoverable rate-limit error without hammering or falling back to YouTube', async () => {
    vi.useFakeTimers();
    try {
      const item = putSingleItem(createQueueItem('Rate Limited Song'));
      registerBuiltInMonochromeProvider();
      providersHost.setActive('streaming', 'sonarium-monochrome');
      const search = vi.spyOn(monochromeHost, 'search').mockResolvedValue([
        {
          id: '11111111111111111',
          title: 'Rate Limited Song',
          duration: null,
          thumbnail: null,
          channel: 'Test Artist',
        },
        {
          id: '22222222222222222',
          title: 'Rate Limited Song',
          duration: null,
          thumbnail: null,
          channel: 'Test Artist',
        },
      ]);
      const getStream = vi
        .spyOn(monochromeHost, 'getStream')
        .mockRejectedValue(
          new Error('Monochrome source picker rate limited (429)'),
        );
      const youtubeSearch = vi.fn(async (_artist: string, title: string) => [
        candidate('youtube-1', 'youtube', title),
      ]);
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: youtubeSearch,
        getStreamUrl: vi.fn(),
      });

      const pending = streamResolution.resolve(item, { autoPlay: true });
      await vi.advanceTimersByTimeAsync(20_000);
      await pending;

      expect(search).toHaveBeenCalledTimes(1);
      // Rate limit is endpoint-wide; sibling candidates must not hammer it.
      expect(getStream).toHaveBeenCalledTimes(1);
      expect(youtubeSearch).not.toHaveBeenCalled();
      const current = useQueueStore.getState().getItemById(item.id);
      expect(current?.status).toBe('error');
      expect(current?.error).toBe('streaming:errors.rateLimited');
      expect(useSoundStore.getState().src).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls through to another provider candidate when one provider is rate-limited in all-provider mode', async () => {
    vi.useFakeTimers();
    try {
      const item = putSingleItem(createQueueItem('Mixed Rate Limited Song'));
      registerBuiltInMonochromeProvider();
      providersHost.setActive('streaming', 'sonarium-monochrome');
      vi.spyOn(monochromeHost, 'search').mockResolvedValue([
        {
          id: '11111111111111111',
          title: 'Mixed Rate Limited Song',
          duration: null,
          thumbnail: null,
          channel: 'Test Artist',
        },
      ]);
      vi.spyOn(monochromeHost, 'getStream').mockRejectedValue(
        new Error('Monochrome source picker rate limited (429)'),
      );
      const youtubeGetStream = vi.fn(async () => ({
        url: 'https://youtube.test/stream',
        protocol: 'https' as const,
        mimeType: 'audio/webm',
        container: 'webm',
        codec: 'opus',
      }));
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn(async (_artist: string, title: string) => [
          candidate('youtube-1', 'youtube', title),
        ]),
        getStreamUrl: youtubeGetStream,
      });

      const pending = streamResolution.resolve(item, {
        autoPlay: true,
        allProviders: true,
      });
      await vi.advanceTimersByTimeAsync(20_000);
      await pending;

      expect(youtubeGetStream).toHaveBeenCalled();
      const current = useQueueStore.getState().getItemById(item.id);
      expect(current?.status).toBe('success');
      expect(current?.error).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not race a pending Monochrome playback check with the provider timeout', async () => {
    vi.useFakeTimers();
    try {
      const item = putSingleItem(createQueueItem('Slow Challenge Song'));
      registerBuiltInMonochromeProvider();
      providersHost.setActive('streaming', 'sonarium-monochrome');
      let rejectChallenge: ((error: Error) => void) | undefined;
      const pendingChallenge = new Promise<never>((_resolve, reject) => {
        rejectChallenge = reject;
      });
      const streamInfo = {
        stream_url: 'https://apiv2.monochrome.st/flac',
        duration: null,
        title: null,
        container: 'flac',
        codec: 'flac',
        album: null,
        artists: [],
        album_artists: [],
        upload_date: null,
        source: 'qobuz',
      };
      const getStream = vi
        .spyOn(monochromeHost, 'getStream')
        .mockReturnValueOnce(pendingChallenge)
        .mockResolvedValueOnce(streamInfo);
      let resolveSearch:
        | ((results: Awaited<ReturnType<typeof monochromeHost.search>>) => void)
        | undefined;
      const search = vi.spyOn(monochromeHost, 'search').mockImplementation(
        () =>
          new Promise<Awaited<ReturnType<typeof monochromeHost.search>>>(
            (resolve) => {
              resolveSearch = resolve;
            },
          ),
      );
      const youtubeSearch = vi.fn(async (_artist: string, title: string) => [
        candidate('youtube-1', 'youtube', title),
      ]);
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: youtubeSearch,
        getStreamUrl: vi.fn(),
      });

      const monochrome = providersHost.get(
        'sonarium-monochrome',
        'streaming',
      ) as { getStreamUrl: (id: string) => Promise<unknown> };
      const abandoned = monochrome
        .getStreamUrl('11111111111111111')
        .catch(() => undefined);
      await vi.advanceTimersByTimeAsync(0);
      expect(getStream).toHaveBeenCalledTimes(1);

      const resolving = streamResolution.resolve(item, { autoPlay: true });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(search).toHaveBeenCalledTimes(1);
      expect(youtubeSearch).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(60_000);
      expect(youtubeSearch).not.toHaveBeenCalled();

      resolveSearch?.([
        {
          id: '22222222222222222',
          title: 'Slow Challenge Song',
          duration: null,
          thumbnail: null,
          channel: 'Test Artist',
        },
      ]);
      await vi.advanceTimersByTimeAsync(0);
      await resolving;

      expect(youtubeSearch).not.toHaveBeenCalled();
      expect(getStream).toHaveBeenCalledTimes(2);
      const current = useQueueStore.getState().getItemById(item.id);
      expect(current?.status).toBe('success');
      expect(current?.error).toBeUndefined();

      rejectChallenge?.(new Error('Monochrome playback check was cancelled'));
      await abandoned;
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not reuse cached candidates from another provider after switching to Monochrome', async () => {
    const item = putSingleItem(createQueueItem('Switch Provider Song'));
    useQueueStore.getState().updateItemState(item.id, {
      track: {
        ...item.track,
        streamCandidates: [
          {
            ...candidate('old-yt', 'youtube', 'Switch Provider Song'),
            lastResolvedAtIso: new Date().toISOString(),
            stream: {
              url: 'https://cdn.example/old-yt.mp3',
              protocol: 'https',
              source: { provider: 'youtube', id: 'old-yt' },
            },
          },
        ],
      },
    });
    registerBuiltInMonochromeProvider();
    providersHost.setActive('streaming', 'sonarium-monochrome');
    const youtubeGetStream = vi.fn();
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: vi.fn(),
      getStreamUrl: youtubeGetStream,
    });
    const search = vi.spyOn(monochromeHost, 'search').mockResolvedValue([
      {
        id: '44444444444444444',
        title: 'Switch Provider Song',
        duration: null,
        thumbnail: null,
        channel: 'Test Artist',
      },
    ]);
    vi.spyOn(monochromeHost, 'getStream').mockResolvedValue({
      stream_url: 'https://apiv2.monochrome.st/stream/new.flac',
      duration: null,
      title: null,
      container: 'flac',
      codec: 'flac',
      album: null,
      artists: [],
      album_artists: [],
      upload_date: null,
      source: 'qobuz',
    });

    const queued = useQueueStore.getState().getItemById(item.id)!;
    await streamResolution.resolve(queued, { autoPlay: true });

    expect(search).toHaveBeenCalled();
    expect(youtubeGetStream).not.toHaveBeenCalled();
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('success');
    expect(current?.track.streamCandidates?.[0]?.source?.provider).toBe(
      'sonarium-monochrome',
    );
  });

  it('does not reuse a cached candidate from another provider in bulk search', async () => {
    const item = putSingleItem(createQueueItem('Bulk Search Song'));
    useQueueStore.getState().updateItemState(item.id, {
      track: {
        ...item.track,
        streamCandidates: [
          {
            ...candidate('old-sc', 'soundcloud-stream', 'Bulk Search Song'),
            lastResolvedAtIso: new Date().toISOString(),
          },
        ],
      },
    });
    registerBuiltInMonochromeProvider();
    providersHost.setActive('streaming', 'sonarium-monochrome');
    const search = vi.spyOn(monochromeHost, 'search').mockResolvedValue([
      {
        id: '55555555555555555',
        title: 'Bulk Search Song',
        duration: null,
        thumbnail: null,
        channel: 'Test Artist',
      },
    ]);

    const { candidatesForTrack } = await import('./candidateSource');
    const queued = useQueueStore.getState().getItemById(item.id)!;
    const candidates = await candidatesForTrack(queued.track);

    expect(search).toHaveBeenCalled();
    expect(candidates?.map((entry) => entry.source?.provider)).toEqual([
      'sonarium-monochrome',
    ]);
  });

  it('keeps a local cached candidate after switching provider', async () => {
    const item = putSingleItem(createQueueItem('Local Cached Song'));
    useQueueStore.getState().updateItemState(item.id, {
      track: {
        ...item.track,
        streamCandidates: [
          {
            ...candidate('local-1', 'youtube', 'Local Cached Song'),
            lastResolvedAtIso: new Date().toISOString(),
            stream: {
              url: 'file:///music/local.flac',
              protocol: 'file',
              source: { provider: 'youtube', id: 'local-1' },
            },
          },
        ],
      },
    });
    registerBuiltInMonochromeProvider();
    providersHost.setActive('streaming', 'sonarium-monochrome');
    const search = vi.spyOn(monochromeHost, 'search');

    const queued = useQueueStore.getState().getItemById(item.id)!;
    await streamResolution.resolve(queued, { autoPlay: true });

    expect(search).not.toHaveBeenCalled();
    expect(useSoundStore.getState().src?.url).toBe('file:///music/local.flac');
  });

  it('preserves an explicitly selected candidate from another provider', async () => {
    const item = putSingleItem(createQueueItem('Explicit Pick Song'));
    const selected = {
      ...candidate('picked-1', 'youtube', 'Explicit Pick Song'),
      lastResolvedAtIso: new Date().toISOString(),
      stream: {
        url: 'https://cdn.example/picked.mp3',
        protocol: 'https' as const,
        source: { provider: 'youtube', id: 'picked-1' },
      },
    };
    useQueueStore.getState().updateItemState(item.id, {
      track: { ...item.track, streamCandidates: [selected] },
    });
    useQueueStore.getState().selectCandidate(item.id, selected.id);
    registerBuiltInMonochromeProvider();
    providersHost.setActive('streaming', 'sonarium-monochrome');
    const search = vi.spyOn(monochromeHost, 'search');

    const queued = useQueueStore.getState().getItemById(item.id)!;
    await streamResolution.resolve(queued, { autoPlay: true });

    expect(search).not.toHaveBeenCalled();
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('success');
    expect(current?.track.streamCandidates?.[0]?.id).toBe('picked-1');
  });

  it('plays an explicitly selected Monochrome candidate when its title differs', async () => {
    const item = putSingleItem(createQueueItem('Selected Version Song'));
    const selected: StreamCandidate = {
      id: '33333333333333333',
      title: 'Selected Version Song (Extended Live)',
      durationMs: 480_000,
      failed: false,
      source: { provider: 'sonarium-monochrome', id: '33333333333333333' },
    };
    useQueueStore.getState().updateItemState(item.id, {
      track: { ...item.track, streamCandidates: [selected] },
    });
    useQueueStore.getState().selectCandidate(item.id, selected.id);
    const searchForTrack = vi.fn();
    const getStreamUrl = vi.fn(async (candidateId: string) => ({
      url: `https://cdn.example/${candidateId}.flac`,
      protocol: 'https' as const,
      source: { provider: 'sonarium-monochrome', id: candidateId },
    }));
    providersHost.register({
      id: 'sonarium-monochrome',
      kind: 'streaming',
      name: 'Monochrome',
      searchForTrack,
      getStreamUrl,
    });
    providersHost.setActive('streaming', 'sonarium-monochrome');

    const queued = useQueueStore.getState().getItemById(item.id)!;
    await streamResolution.resolve(queued, { autoPlay: true });

    expect(searchForTrack).not.toHaveBeenCalled();
    expect(getStreamUrl).toHaveBeenCalledWith(selected.id);
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('success');
    expect(current?.track.streamCandidates?.[0]?.id).toBe(selected.id);
    expect(useSoundStore.getState().src?.url).toContain('/stream/');
  });

  it('plays an explicitly selected cached Monochrome candidate when its title differs', async () => {
    const item = putSingleItem(createQueueItem('Selected Cached Version Song'));
    const selected: StreamCandidate = {
      id: '44444444444444444',
      title: 'Selected Cached Version Song (Live)',
      durationMs: 480_000,
      failed: false,
      lastResolvedAtIso: new Date().toISOString(),
      source: { provider: 'sonarium-monochrome', id: '44444444444444444' },
      stream: {
        url: 'https://apiv2.monochrome.st/stream/cached.flac?s=session',
        protocol: 'https',
        mimeType: 'audio/flac',
        source: { provider: 'sonarium-monochrome', id: '44444444444444444' },
      },
    };
    useQueueStore.getState().updateItemState(item.id, {
      track: { ...item.track, streamCandidates: [selected] },
    });
    useQueueStore.getState().selectCandidate(item.id, selected.id);
    const getStreamUrl = vi.fn();
    providersHost.register({
      id: 'sonarium-monochrome',
      kind: 'streaming',
      name: 'Monochrome',
      searchForTrack: vi.fn(),
      getStreamUrl,
    });
    providersHost.setActive('streaming', 'sonarium-monochrome');

    const queued = useQueueStore.getState().getItemById(item.id)!;
    await streamResolution.resolve(queued, { autoPlay: true });

    expect(getStreamUrl).not.toHaveBeenCalled();
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('success');
    expect(current?.track.streamCandidates?.[0]?.id).toBe(selected.id);
    expect(useSoundStore.getState().src?.url).toContain('/stream/');
  });

  it('retries the excluded provider with fresh candidates as a last resort', async () => {
    const item = putSingleItem(createQueueItem('Recovery Song'));
    const searchForTrack = vi.fn(async (_artist, title: string) => [
      candidate(`fresh-${title}`, 'youtube', title),
    ]);
    const getStreamUrl = vi.fn(async (candidateId: string) => ({
      url: `https://cdn.example/${candidateId}.mp3`,
      protocol: 'https' as const,
      source: { provider: 'youtube', id: candidateId },
    }));
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack,
      getStreamUrl,
    });
    const resolveStreamSpy = vi.spyOn(
      streamingHost,
      'resolveStreamForCandidate',
    );

    await streamResolution.resolveWithFreshStreams(item, {
      autoPlay: true,
      allProviders: true,
      excludeProviders: ['youtube'],
    });

    expect(searchForTrack).toHaveBeenCalledTimes(1);
    expect(resolveStreamSpy).toHaveBeenCalledTimes(1);
    expect(getStreamUrl).toHaveBeenCalledWith('fresh-Recovery Song');
    expect(useQueueStore.getState().getItemById(item.id)?.status).toBe(
      'success',
    );
    expect(useSoundStore.getState().src?.url).toContain('/stream/');
  });
});
